/**
 * FairExam OS — AI Proctoring Engine v1.0
 * 8-Layer Anti-Cheating System
 * Layers: Copy-Paste Block | Fullscreen | Face Detection | Audio Monitor | Suspicion Score | IP Track | Cheat Log | AI Viva
 */

var FairExamProctor = (function () {
    'use strict';

    /* ─── Configuration ───────────────────────────────────────────────── */
    var CONFIG = {
        logUrl: '',            // Set by exam page: URL to log cheat events
        vivaUrl: '',           // Set by exam page: URL to trigger AI viva
        finishUrl: '',         // Set by exam page: URL to finish exam on violation
        examResultId: null,
        examSubject: '',       // Exam name/subject for viva context
        toleranceCount: 3,     // Max events before viva triggered
        modelPath: '',         // Path to face-api models directory
        faceCheckInterval: 3000,  // ms between face checks
        audioSpikeThreshold: 0.15, // RMS volume threshold for noise alert
        audioSpikeWindow: 2000,   // ms to sustain spike before logging
        vivaGeminiUrl: '',     // PHP proxy URL for Gemini API
    };

    /* ─── State ────────────────────────────────────────────────────────── */
    var STATE = {
        violations: 0,
        vivaTriggered: false,
        videoStream: null,
        audioContext: null,
        audioAnalyser: null,
        faceTimer: null,
        audioTimer: null,
        audioSpikeTimeout: null,
        isFullscreen: false,
        modelsLoaded: false,
        vivaActive: false,
        vivaQuestions: [],
        vivaAnswers: [],
        vivaCurrentQ: 0,
        recognition: null,
        speechSynth: window.speechSynthesis || null,
    };

    /* ─── Utility ──────────────────────────────────────────────────────── */
    function logEvent(type, details) {
        var now = new Date().toISOString().slice(0, 19).replace('T', ' ');
        addToCheatPanel(type, details, now);

        if (!CONFIG.logUrl) return;
        fetch(CONFIG.logUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: 'event_type=' + encodeURIComponent(type) +
                  '&details=' + encodeURIComponent(details) +
                  '&exam_result_id=' + encodeURIComponent(CONFIG.examResultId)
        }).catch(function () {});
    }

    function addToCheatPanel(type, details, time) {
        var panel = document.getElementById('proctor-cheat-list');
        if (!panel) return;
        var icons = {
            'tab_switch': '🔀', 'fullscreen_exit': '🖥️', 'copy_attempt': '📋',
            'paste_attempt': '📋', 'right_click': '🖱️', 'multiple_faces': '👥',
            'no_face': '😶', 'face_away': '👀', 'audio_spike': '🔊',
            'multiple_voices': '🗣️', 'viva_triggered': '🤖', 'viva_passed': '✅',
            'viva_failed': '❌'
        };
        var icon = icons[type] || '⚠️';
        var item = document.createElement('div');
        item.className = 'proctor-event-item proctor-event-' + (
            ['viva_passed'].includes(type) ? 'ok' :
            ['multiple_faces','no_face','audio_spike','multiple_voices'].includes(type) ? 'warn' : 'bad'
        );
        item.innerHTML = '<span class="proctor-time">' + (time || 'now') + '</span>' +
                         '<span class="proctor-icon">' + icon + '</span>' +
                         '<span class="proctor-desc"><strong>' + type.replace(/_/g,' ').toUpperCase() + '</strong>: ' + details + '</span>';
        panel.insertBefore(item, panel.firstChild);
        incrementViolation(type);
    }

    var nonViolationEvents = ['viva_passed', 'viva_triggered'];
    function incrementViolation(type) {
        if (nonViolationEvents.includes(type)) return;
        STATE.violations++;
        var counter = document.getElementById('proctor-violation-count');
        if (counter) counter.textContent = STATE.violations;
        var badge = document.getElementById('proctor-risk-badge');
        if (badge) {
            if (STATE.violations >= CONFIG.toleranceCount * 2) {
                badge.textContent = 'CRITICAL'; badge.className = 'proctor-badge badge-critical';
            } else if (STATE.violations >= CONFIG.toleranceCount) {
                badge.textContent = 'HIGH RISK'; badge.className = 'proctor-badge badge-high';
            } else {
                badge.textContent = 'MEDIUM'; badge.className = 'proctor-badge badge-medium';
            }
        }
        // Trigger AI Viva after tolerance_count violations
        if (STATE.violations >= CONFIG.toleranceCount && !STATE.vivaTriggered && !STATE.vivaActive) {
            triggerAIViva();
        }
    }

    /* ─── LAYER 1: Copy-Paste & Right-Click Block ─────────────────────── */
    function initCopyPasteBlock() {
        document.addEventListener('contextmenu', function (e) {
            e.preventDefault();
            logEvent('right_click', 'Right-click attempted');
            showMiniAlert('⚠️ Right-click is disabled during exam');
            return false;
        });
        document.addEventListener('copy', function (e) {
            e.preventDefault();
            logEvent('copy_attempt', 'Ctrl+C / copy attempted');
            showMiniAlert('⚠️ Copying is disabled during exam');
            return false;
        });
        document.addEventListener('cut', function (e) {
            e.preventDefault();
            logEvent('copy_attempt', 'Cut attempted');
            return false;
        });
        document.addEventListener('paste', function (e) {
            e.preventDefault();
            logEvent('paste_attempt', 'Ctrl+V / paste attempted');
            showMiniAlert('⚠️ Pasting is disabled during exam');
            return false;
        });
        document.addEventListener('keydown', function (e) {
            // Block Ctrl+U (view source), Ctrl+S, Ctrl+P, F12
            if ((e.ctrlKey || e.metaKey) && ['u','s','p','a'].includes(e.key.toLowerCase())) {
                e.preventDefault();
                logEvent('copy_attempt', 'Keyboard shortcut blocked: Ctrl+' + e.key.toUpperCase());
                return false;
            }
            if (e.key === 'F12') {
                e.preventDefault();
                logEvent('copy_attempt', 'DevTools shortcut blocked');
                return false;
            }
        });
        // Disable text selection via CSS
        document.body.style.userSelect = 'none';
        document.body.style.webkitUserSelect = 'none';
        document.body.style.msUserSelect = 'none';
    }

    /* ─── LAYER 2: Fullscreen Enforcement ────────────────────────────── */
    function initFullscreen() {
        var el = document.documentElement;
        function requestFS() {
            if (el.requestFullscreen) el.requestFullscreen();
            else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
            else if (el.mozRequestFullScreen) el.mozRequestFullScreen();
        }
        requestFS();

        function onFSChange() {
            var inFS = !!(document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement);
            if (!inFS && STATE.isFullscreen) {
                logEvent('fullscreen_exit', 'Student exited fullscreen/kiosk mode');
                showWarningModal('🖥️ Fullscreen Violation', 
                    'You exited fullscreen mode. This has been reported. Please click "Return to Fullscreen" to continue.',
                    'Return to Fullscreen', function() { requestFS(); });
            }
            STATE.isFullscreen = inFS;
        }
        document.addEventListener('fullscreenchange', onFSChange);
        document.addEventListener('webkitfullscreenchange', onFSChange);
        document.addEventListener('mozfullscreenchange', onFSChange);
        STATE.isFullscreen = true;
    }

    /* ─── LAYER 3: Webcam Face Detection ─────────────────────────────── */
    function initWebcam() {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            logEvent('no_face', 'Webcam not available on this device');
            return;
        }

        var constraints = { video: { width: 320, height: 240, facingMode: 'user' }, audio: true };
        navigator.mediaDevices.getUserMedia(constraints).then(function (stream) {
            STATE.videoStream = stream;
            var video = document.getElementById('proctor-webcam');
            if (video) {
                video.srcObject = stream;
                video.play();
            }
            initAudioMonitor(stream);
            if (STATE.modelsLoaded) {
                startFaceDetection(video);
            } else {
                // Load face-api models
                var modelPath = CONFIG.modelPath;
                Promise.all([
                    faceapi.nets.tinyFaceDetector.loadFromUri(modelPath),
                    faceapi.nets.faceLandmark68TinyNet.loadFromUri(modelPath)
                ]).then(function () {
                    STATE.modelsLoaded = true;
                    startFaceDetection(video);
                }).catch(function (err) {
                    console.warn('Face-api models failed to load:', err);
                });
            }
        }).catch(function (err) {
            console.warn('Webcam access denied:', err);
            logEvent('no_face', 'Webcam permission denied — cannot verify student presence');
            showMiniAlert('⚠️ Please allow webcam access for this exam');
        });
    }

    var consecutiveNoFace = 0;
    var consecutiveMultiFace = 0;

    function startFaceDetection(video) {
        if (!video) return;
        STATE.faceTimer = setInterval(function () {
            if (!video.readyState || video.readyState < 2) return;
            faceapi.detectAllFaces(video, new faceapi.TinyFaceDetectorOptions({
                inputSize: 160, scoreThreshold: 0.5
            })).withFaceLandmarks(true).then(function (detections) {
                var count = detections.length;
                var badge = document.getElementById('proctor-face-badge');

                if (count === 0) {
                    consecutiveNoFace++;
                    consecutiveMultiFace = 0;
                    if (badge) { badge.textContent = '😶 No Face'; badge.style.background = '#e74c3c'; }
                    if (consecutiveNoFace >= 3) {
                        logEvent('no_face', 'No face detected for ' + (consecutiveNoFace * CONFIG.faceCheckInterval / 1000) + 's');
                        consecutiveNoFace = 0;
                        showWarningModal('😶 Face Not Detected', 
                            'Your face is not visible in the webcam. Please ensure proper lighting and face the camera directly.',
                            'I\'m Here', null);
                    }
                } else if (count > 1) {
                    consecutiveMultiFace++;
                    consecutiveNoFace = 0;
                    if (badge) { badge.textContent = '👥 ' + count + ' Faces'; badge.style.background = '#e74c3c'; }
                    if (consecutiveMultiFace >= 2) {
                        logEvent('multiple_faces', count + ' faces detected in webcam — possible impersonation');
                        consecutiveMultiFace = 0;
                        showWarningModal('👥 Multiple People Detected',
                            'More than one face has been detected in your webcam. This has been reported. You must be alone during the exam.',
                            'I Understand', null);
                    }
                } else {
                    consecutiveNoFace = 0;
                    consecutiveMultiFace = 0;
                    // Check head pose (looking away) using landmarks
                    if (detections[0].landmarks) {
                        var landmarks = detections[0].landmarks.positions;
                        checkHeadPose(landmarks, badge);
                    } else {
                        if (badge) { badge.textContent = '✅ Face OK'; badge.style.background = '#27ae60'; }
                    }
                }
            }).catch(function () {});
        }, CONFIG.faceCheckInterval);
    }

    var consecutiveLookAway = 0;
    function checkHeadPose(landmarks, badge) {
        // Simple heuristic: nose tip vs eye center offset indicates head turn
        var leftEye = landmarks[36];
        var rightEye = landmarks[45];
        var nose = landmarks[30];
        if (!leftEye || !rightEye || !nose) {
            if (badge) { badge.textContent = '✅ Face OK'; badge.style.background = '#27ae60'; }
            return;
        }
        var eyeCenterX = (leftEye.x + rightEye.x) / 2;
        var faceWidth = Math.abs(rightEye.x - leftEye.x);
        var offset = Math.abs(nose.x - eyeCenterX);
        var ratio = offset / (faceWidth || 1);

        if (ratio > 0.4) {
            consecutiveLookAway++;
            if (badge) { badge.textContent = '👀 Looking Away'; badge.style.background = '#f39c12'; }
            if (consecutiveLookAway >= 3) {
                logEvent('face_away', 'Student appears to be looking away from screen (ratio: ' + ratio.toFixed(2) + ')');
                consecutiveLookAway = 0;
            }
        } else {
            consecutiveLookAway = 0;
            if (badge) { badge.textContent = '✅ Face OK'; badge.style.background = '#27ae60'; }
        }
    }

    /* ─── LAYER 4: Audio Monitoring (Multiple Voices / Noise) ────────── */
    function initAudioMonitor(stream) {
        try {
            var AudioCtx = window.AudioContext || window.webkitAudioContext;
            STATE.audioContext = new AudioCtx();
            var source = STATE.audioContext.createMediaStreamSource(stream);
            STATE.audioAnalyser = STATE.audioContext.createAnalyser();
            STATE.audioAnalyser.fftSize = 256;
            source.connect(STATE.audioAnalyser);

            var bufferLength = STATE.audioAnalyser.frequencyBinCount;
            var dataArray = new Uint8Array(bufferLength);
            var spikeStart = null;
            var lastSpikeLog = 0;

            STATE.audioTimer = setInterval(function () {
                STATE.audioAnalyser.getByteFrequencyData(dataArray);
                // Calculate RMS
                var sum = 0;
                for (var i = 0; i < bufferLength; i++) sum += (dataArray[i] / 255) * (dataArray[i] / 255);
                var rms = Math.sqrt(sum / bufferLength);

                var bar = document.getElementById('proctor-audio-bar');
                if (bar) {
                    var pct = Math.min(100, Math.round(rms * 400));
                    bar.style.width = pct + '%';
                    bar.style.background = rms > CONFIG.audioSpikeThreshold ? '#e74c3c' : '#27ae60';
                }

                var now = Date.now();
                if (rms > CONFIG.audioSpikeThreshold) {
                    if (!spikeStart) spikeStart = now;
                    // If sustained for > audioSpikeWindow and not logged recently
                    if ((now - spikeStart) > CONFIG.audioSpikeWindow && (now - lastSpikeLog) > 10000) {
                        logEvent('audio_spike', 'Sustained background noise detected (RMS: ' + rms.toFixed(3) + ')');
                        lastSpikeLog = now;
                        spikeStart = null;
                        // Check for multiple voices using frequency peaks
                        detectMultipleVoices(dataArray, bufferLength);
                    }
                } else {
                    spikeStart = null;
                }
            }, 200);
        } catch (e) {
            console.warn('Audio monitor init failed:', e);
        }
    }

    var multiVoiceLastLog = 0;
    function detectMultipleVoices(dataArray, bufferLength) {
        // Count frequency peaks in voice range (85-255 Hz for human, mapped to bins)
        var peaks = 0;
        var sampleRate = STATE.audioContext ? STATE.audioContext.sampleRate : 44100;
        var binSize = sampleRate / (2 * bufferLength);
        var voiceStart = Math.floor(85 / binSize);
        var voiceEnd = Math.min(Math.floor(3000 / binSize), bufferLength - 1);
        var prevVal = 0;
        for (var i = voiceStart; i <= voiceEnd; i++) {
            var val = dataArray[i];
            if (val > 80 && val > prevVal && (i === voiceEnd || dataArray[i+1] < val)) {
                peaks++;
            }
            prevVal = val;
        }
        var now = Date.now();
        if (peaks >= 4 && (now - multiVoiceLastLog) > 15000) {
            logEvent('multiple_voices', 'Multiple voice frequencies detected (' + peaks + ' peaks) — possible background conversation');
            multiVoiceLastLog = now;
        }
    }

    /* ─── LAYER 5 + 6: Handled server-side (time-per-question + IP) ──── */

    /* ─── LAYER 7: Proctoring HUD (Cheat Event Log Panel) ──────────────*/
    function buildProctorHUD() {
        var hud = document.createElement('div');
        hud.id = 'proctor-hud';
        hud.innerHTML = [
            '<div id="proctor-header">',
              '<span id="proctor-title">🛡️ FairExam AI Proctor</span>',
              '<span id="proctor-risk-badge" class="proctor-badge badge-low">LOW</span>',
              '<span id="proctor-violation-count" class="proctor-vcount">0</span> events',
              '<button id="proctor-toggle-btn" onclick="FairExamProctor.togglePanel()">▼</button>',
            '</div>',
            '<div id="proctor-body">',
              '<div id="proctor-webcam-wrap">',
                '<video id="proctor-webcam" autoplay muted playsinline></video>',
                '<div id="proctor-face-badge">🔄 Loading...</div>',
              '</div>',
              '<div id="proctor-audio-wrap">',
                '<div id="proctor-audio-label">🎙️ Audio Level:</div>',
                '<div id="proctor-audio-track"><div id="proctor-audio-bar"></div></div>',
              '</div>',
              '<div id="proctor-cheat-label">📋 Event Log:</div>',
              '<div id="proctor-cheat-list"></div>',
            '</div>'
        ].join('');
        document.body.appendChild(hud);
        injectHUDStyles();
    }

    function injectHUDStyles() {
        var style = document.createElement('style');
        style.textContent = [
            '#proctor-hud{position:fixed;bottom:10px;right:10px;width:280px;background:rgba(15,20,30,0.95);',
            'border:2px solid #2ecc71;border-radius:12px;z-index:99999;font-family:monospace;font-size:11px;',
            'color:#ecf0f1;box-shadow:0 4px 20px rgba(0,255,100,0.3);transition:all 0.3s;}',
            '#proctor-header{display:flex;align-items:center;gap:6px;padding:8px 10px;',
            'background:rgba(46,204,113,0.15);border-radius:10px 10px 0 0;cursor:pointer;}',
            '#proctor-title{font-weight:bold;font-size:12px;flex:1;color:#2ecc71;}',
            '#proctor-toggle-btn{background:none;border:none;color:#aaa;cursor:pointer;font-size:14px;padding:0;}',
            '#proctor-body{padding:8px;max-height:350px;overflow:hidden;}',
            '#proctor-webcam-wrap{position:relative;margin-bottom:8px;}',
            '#proctor-webcam{width:100%;height:80px;object-fit:cover;border-radius:6px;background:#111;}',
            '#proctor-face-badge{position:absolute;bottom:4px;left:4px;font-size:10px;',
            'background:rgba(0,0,0,0.7);padding:2px 6px;border-radius:4px;color:#fff;}',
            '#proctor-audio-track{background:#1a2030;border-radius:4px;height:6px;margin:4px 0 8px;overflow:hidden;}',
            '#proctor-audio-bar{height:100%;width:0%;background:#27ae60;border-radius:4px;transition:width 0.2s,background 0.3s;}',
            '#proctor-cheat-list{max-height:160px;overflow-y:auto;}',
            '.proctor-event-item{padding:4px 6px;margin:2px 0;border-radius:4px;line-height:1.4;',
            'border-left:3px solid #555;background:rgba(255,255,255,0.04);}',
            '.proctor-event-ok{border-left-color:#27ae60;}',
            '.proctor-event-warn{border-left-color:#f39c12;}',
            '.proctor-event-bad{border-left-color:#e74c3c;}',
            '.proctor-time{font-size:9px;color:#888;display:block;}',
            '.proctor-icon{margin-right:4px;}',
            '.proctor-badge{font-size:9px;padding:2px 6px;border-radius:10px;font-weight:bold;}',
            '.badge-low{background:#27ae60;color:#fff;}',
            '.badge-medium{background:#f39c12;color:#fff;}',
            '.badge-high{background:#e74c3c;color:#fff;}',
            '.badge-critical{background:#8e44ad;color:#fff;animation:pulse 1s infinite;}',
            '.proctor-vcount{font-size:12px;font-weight:bold;color:#f39c12;}',
            '@keyframes pulse{0%,100%{opacity:1;}50%{opacity:0.5;}}',

            /* Warning Modal */
            '#proctor-modal-overlay{position:fixed;inset:0;background:rgba(0,0,0,0.85);z-index:999999;',
            'display:flex;align-items:center;justify-content:center;animation:fadein 0.3s;}',
            '#proctor-modal{background:linear-gradient(135deg,#1a1a2e,#16213e);border:2px solid #e74c3c;',
            'border-radius:16px;padding:30px;max-width:480px;width:90%;text-align:center;',
            'box-shadow:0 0 40px rgba(231,76,60,0.4);}',
            '#proctor-modal h2{color:#e74c3c;margin:0 0 12px;font-size:22px;}',
            '#proctor-modal p{color:#ecf0f1;line-height:1.6;margin:0 0 20px;}',
            '#proctor-modal button{padding:10px 24px;border:none;border-radius:8px;',
            'cursor:pointer;font-size:14px;font-weight:bold;background:#e74c3c;color:#fff;',
            'transition:transform 0.2s;}',
            '#proctor-modal button:hover{transform:scale(1.05);}',
            '@keyframes fadein{from{opacity:0;}to{opacity:1;}}',

            /* AI Viva Modal */
            '#viva-modal{background:linear-gradient(135deg,#0f0c29,#302b63,#24243e);border:2px solid #9b59b6;',
            'border-radius:16px;padding:30px;max-width:600px;width:90%;box-shadow:0 0 60px rgba(155,89,182,0.5);}',
            '#viva-modal h2{color:#9b59b6;margin:0 0 8px;font-size:24px;}',
            '#viva-question{color:#ecf0f1;font-size:16px;line-height:1.6;background:rgba(255,255,255,0.05);',
            'padding:16px;border-radius:8px;margin:16px 0;min-height:60px;}',
            '#viva-status{color:#3498db;font-size:13px;margin:8px 0;}',
            '#viva-transcript{color:#2ecc71;font-size:13px;background:rgba(0,0,0,0.3);',
            'padding:10px;border-radius:6px;min-height:40px;margin:8px 0;font-style:italic;}',
            '#viva-progress{color:#f39c12;font-size:12px;margin:8px 0;}',
            '#viva-listen-btn{padding:12px 32px;background:linear-gradient(135deg,#9b59b6,#8e44ad);',
            'color:#fff;border:none;border-radius:8px;cursor:pointer;font-size:15px;',
            'font-weight:bold;margin-top:8px;transition:all 0.3s;}',
            '#viva-listen-btn:hover{transform:scale(1.05);box-shadow:0 4px 15px rgba(155,89,182,0.4);}',
            '#viva-listen-btn:disabled{opacity:0.5;cursor:not-allowed;transform:none;}',
            '.viva-score-item{padding:8px 12px;margin:4px 0;border-radius:6px;background:rgba(255,255,255,0.05);}',
            '.viva-score-pass{border-left:3px solid #27ae60;}',
            '.viva-score-fail{border-left:3px solid #e74c3c;}',
        ].join('');
        document.head.appendChild(style);
    }

    function togglePanel() {
        var body = document.getElementById('proctor-body');
        var btn = document.getElementById('proctor-toggle-btn');
        if (!body) return;
        if (body.style.display === 'none') {
            body.style.display = 'block'; if (btn) btn.textContent = '▼';
        } else {
            body.style.display = 'none'; if (btn) btn.textContent = '▲';
        }
    }

    /* ─── Warning Modal ───────────────────────────────────────────────── */
    function showWarningModal(title, message, btnText, callback) {
        removeModal();
        var overlay = document.createElement('div');
        overlay.id = 'proctor-modal-overlay';
        overlay.innerHTML = [
            '<div id="proctor-modal">',
              '<h2>' + title + '</h2>',
              '<p>' + message + '</p>',
              '<button id="proctor-modal-btn">' + (btnText || 'OK') + '</button>',
            '</div>'
        ].join('');
        document.body.appendChild(overlay);
        document.getElementById('proctor-modal-btn').onclick = function () {
            removeModal();
            if (callback) callback();
        };
    }

    function showMiniAlert(msg) {
        var el = document.createElement('div');
        el.style.cssText = 'position:fixed;top:60px;left:50%;transform:translateX(-50%);' +
            'background:#e74c3c;color:#fff;padding:10px 20px;border-radius:8px;' +
            'z-index:999998;font-weight:bold;font-family:sans-serif;font-size:13px;' +
            'box-shadow:0 4px 12px rgba(0,0,0,0.3);animation:fadein 0.3s;';
        el.textContent = msg;
        document.body.appendChild(el);
        setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 3000);
    }

    function removeModal() {
        var existing = document.getElementById('proctor-modal-overlay');
        if (existing) existing.parentNode.removeChild(existing);
    }

    /* ─── LAYER 8: AI Viva ────────────────────────────────────────────── */
    function triggerAIViva() {
        STATE.vivaTriggered = true;
        STATE.vivaActive = true;
        logEvent('viva_triggered', 'AI Viva initiated after ' + STATE.violations + ' violations');

        // Pause exam timer visually
        var examPanel = document.getElementById('printajax');
        if (examPanel) examPanel.style.pointerEvents = 'none';

        // Fetch questions from Gemini via PHP proxy
        fetchVivaQuestions().then(function (questions) {
            STATE.vivaQuestions = questions;
            STATE.vivaAnswers = [];
            STATE.vivaCurrentQ = 0;
            showVivaModal();
        }).catch(function () {
            // Fallback generic questions if API fails
            STATE.vivaQuestions = [
                "Please explain your understanding of the main topic of this exam.",
                "Describe the most important concept you have studied for this subject.",
                "What approach would you take to solve a problem in this subject area?"
            ];
            STATE.vivaAnswers = [];
            STATE.vivaCurrentQ = 0;
            showVivaModal();
        });
    }

    function fetchVivaQuestions() {
        return fetch(CONFIG.vivaGeminiUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: 'action=generate_questions&subject=' + encodeURIComponent(CONFIG.examSubject) +
                  '&exam_result_id=' + encodeURIComponent(CONFIG.examResultId)
        }).then(function (r) { return r.json(); })
          .then(function (data) {
              if (data.questions && data.questions.length >= 3) return data.questions;
              throw new Error('Invalid questions');
          });
    }

    function showVivaModal() {
        removeModal();
        var overlay = document.createElement('div');
        overlay.id = 'proctor-modal-overlay';
        overlay.style.zIndex = '9999999';
        overlay.innerHTML = [
            '<div id="viva-modal">',
              '<h2>🤖 AI Integrity Viva</h2>',
              '<p style="color:#aaa;font-size:13px;">Suspicious activity was detected. Please answer the following questions verbally to verify your knowledge.</p>',
              '<div id="viva-progress">Question <span id="viva-q-num">1</span> of 3</div>',
              '<div id="viva-question">Loading question...</div>',
              '<div id="viva-status">Press the button below, then speak your answer clearly.</div>',
              '<div id="viva-transcript"><em>Your answer will appear here...</em></div>',
              '<div id="viva-scores"></div>',
              '<button id="viva-listen-btn" onclick="FairExamProctor.startListening()">🎙️ Speak Answer</button>',
            '</div>'
        ].join('');
        document.body.appendChild(overlay);
        askVivaQuestion(STATE.vivaCurrentQ);
    }

    function askVivaQuestion(idx) {
        var qEl = document.getElementById('viva-question');
        var numEl = document.getElementById('viva-q-num');
        var statusEl = document.getElementById('viva-status');
        var transcriptEl = document.getElementById('viva-transcript');
        var btn = document.getElementById('viva-listen-btn');

        if (qEl) qEl.textContent = STATE.vivaQuestions[idx];
        if (numEl) numEl.textContent = idx + 1;
        if (statusEl) statusEl.textContent = 'Press "Speak Answer" and answer the question verbally.';
        if (transcriptEl) transcriptEl.innerHTML = '<em>Your answer will appear here...</em>';
        if (btn) { btn.disabled = false; btn.textContent = '🎙️ Speak Answer'; }

        // Text-to-speech: read the question
        if (STATE.speechSynth && STATE.speechSynth.speak) {
            var utter = new SpeechSynthesisUtterance('Question ' + (idx + 1) + ': ' + STATE.vivaQuestions[idx]);
            utter.rate = 0.9;
            STATE.speechSynth.speak(utter);
        }
    }

    function startListening() {
        var SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SpeechRecognition) {
            document.getElementById('viva-status').textContent = '⚠️ Speech recognition not supported. Please type your answer.';
            showTypeInput();
            return;
        }
        var btn = document.getElementById('viva-listen-btn');
        var statusEl = document.getElementById('viva-status');
        var transcriptEl = document.getElementById('viva-transcript');
        if (btn) { btn.disabled = true; btn.textContent = '🔴 Listening...'; }
        if (statusEl) statusEl.textContent = '🎙️ Listening... Speak your answer now.';

        STATE.recognition = new SpeechRecognition();
        STATE.recognition.continuous = false;
        STATE.recognition.interimResults = true;
        STATE.recognition.lang = 'en-US';
        STATE.recognition.maxAlternatives = 1;

        STATE.recognition.onresult = function (event) {
            var transcript = '';
            for (var i = 0; i < event.results.length; i++) {
                transcript += event.results[i][0].transcript;
            }
            if (transcriptEl) transcriptEl.textContent = transcript;
        };

        STATE.recognition.onend = function () {
            var transcript = transcriptEl ? transcriptEl.textContent : '';
            if (transcript && transcript.trim().length > 5) {
                evaluateVivaAnswer(STATE.vivaCurrentQ, transcript);
            } else {
                if (btn) { btn.disabled = false; btn.textContent = '🎙️ Speak Answer'; }
                if (statusEl) statusEl.textContent = '⚠️ No answer detected. Please try again.';
            }
        };

        STATE.recognition.onerror = function () {
            if (btn) { btn.disabled = false; btn.textContent = '🎙️ Try Again'; }
            if (statusEl) statusEl.textContent = '⚠️ Could not hear you. Try again.';
        };

        STATE.recognition.start();
    }

    function showTypeInput() {
        var btn = document.getElementById('viva-listen-btn');
        var statusEl = document.getElementById('viva-status');
        var inp = document.createElement('div');
        inp.innerHTML = '<textarea id="viva-typed-ans" rows="3" style="width:100%;padding:8px;border-radius:6px;border:1px solid #555;background:#1a1a2e;color:#fff;margin:8px 0;font-size:13px;" placeholder="Type your answer here..."></textarea>';
        if (btn) btn.parentNode.insertBefore(inp, btn);
        if (btn) { btn.textContent = '✅ Submit Answer'; btn.disabled = false; btn.onclick = function () {
            var typed = document.getElementById('viva-typed-ans');
            if (typed && typed.value.trim().length > 5) {
                evaluateVivaAnswer(STATE.vivaCurrentQ, typed.value);
            }
        }; }
    }

    function evaluateVivaAnswer(idx, answer) {
        var statusEl = document.getElementById('viva-status');
        var btn = document.getElementById('viva-listen-btn');
        if (statusEl) statusEl.textContent = '🤖 AI is evaluating your answer...';
        if (btn) { btn.disabled = true; btn.textContent = '⏳ Evaluating...'; }

        fetch(CONFIG.vivaGeminiUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: 'action=evaluate_answer&subject=' + encodeURIComponent(CONFIG.examSubject) +
                  '&question=' + encodeURIComponent(STATE.vivaQuestions[idx]) +
                  '&answer=' + encodeURIComponent(answer) +
                  '&exam_result_id=' + encodeURIComponent(CONFIG.examResultId)
        }).then(function (r) { return r.json(); })
          .then(function (data) {
              var score = data.score || 0;
              var feedback = data.feedback || '';
              STATE.vivaAnswers.push({ q: STATE.vivaQuestions[idx], a: answer, score: score, feedback: feedback });
              showAnswerScore(idx, score, feedback);
              STATE.vivaCurrentQ++;
              if (STATE.vivaCurrentQ < 3) {
                  setTimeout(function () { askVivaQuestion(STATE.vivaCurrentQ); }, 2000);
              } else {
                  setTimeout(function () { finishViva(); }, 2000);
              }
          }).catch(function () {
              // Fallback scoring if API unavailable
              STATE.vivaAnswers.push({ q: STATE.vivaQuestions[idx], a: answer, score: 40, feedback: 'Could not evaluate automatically.' });
              showAnswerScore(idx, 40, 'Auto-evaluation unavailable.');
              STATE.vivaCurrentQ++;
              if (STATE.vivaCurrentQ < 3) {
                  setTimeout(function () { askVivaQuestion(STATE.vivaCurrentQ); }, 2000);
              } else {
                  setTimeout(function () { finishViva(); }, 2000);
              }
          });
    }

    function showAnswerScore(idx, score, feedback) {
        var scoresEl = document.getElementById('viva-scores');
        if (!scoresEl) return;
        var cls = score >= 50 ? 'viva-score-pass' : 'viva-score-fail';
        var icon = score >= 50 ? '✅' : '❌';
        var item = document.createElement('div');
        item.className = 'viva-score-item ' + cls;
        item.innerHTML = icon + ' Q' + (idx + 1) + ': <strong>' + score + '/100</strong> — <em style="color:#aaa;font-size:11px;">' + feedback + '</em>';
        scoresEl.appendChild(item);
    }

    function finishViva() {
        var totalScore = STATE.vivaAnswers.reduce(function (s, a) { return s + (a.score || 0); }, 0);
        var avgScore = Math.round(totalScore / 3);
        var verdict = avgScore >= 40 ? 'Pass' : 'Fail';

        // Save viva log
        fetch(CONFIG.logUrl.replace('logcheat', 'vivalog'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: 'exam_result_id=' + encodeURIComponent(CONFIG.examResultId) +
                  '&viva_data=' + encodeURIComponent(JSON.stringify(STATE.vivaAnswers)) +
                  '&viva_score=' + avgScore +
                  '&viva_verdict=' + verdict
        }).catch(function () {});

        logEvent(verdict === 'Pass' ? 'viva_passed' : 'viva_failed', 'AI Viva complete. Score: ' + avgScore + '/100 — Verdict: ' + verdict);

        removeModal();
        STATE.vivaActive = false;

        if (verdict === 'Fail') {
            showWarningModal('❌ Viva Not Passed',
                'Your AI Viva score was ' + avgScore + '/100. Your exam will now be submitted automatically.',
                'Submit Exam', function () {
                    if (CONFIG.finishUrl) window.location = CONFIG.finishUrl;
                });
        } else {
            showWarningModal('✅ Viva Passed',
                'Your AI Viva score was ' + avgScore + '/100. You may now continue your exam.',
                'Continue Exam', function () {
                    var examPanel = document.getElementById('printajax');
                    if (examPanel) examPanel.style.pointerEvents = '';
                });
        }
    }

    /* ─── Public API ──────────────────────────────────────────────────── */
    return {
        init: function (options) {
            Object.assign(CONFIG, options);
            buildProctorHUD();
            initCopyPasteBlock();
            initFullscreen();
            initWebcam();
        },
        togglePanel: togglePanel,
        startListening: startListening,
        logEvent: logEvent
    };
})();
