<?php
/**
 * FairExam OS — AI Viva Controller
 * PHP Proxy for Gemini API (keeps API key server-side)
 */

App::uses('CakeTime', 'Utility');

class VivaController extends AppController
{
    public $components = array('RequestHandler');
    public $autoRender = false;

    public function beforeFilter()
    {
        parent::beforeFilter();
        $this->authenticate();
        $this->geminiKey = Configure::read('Gemini.apiKey');
        // Try multiple models — first available wins
        $this->geminiModels = array(
            'gemini-2.0-flash',
            'gemini-2.5-flash',
            'gemini-2.0-flash-lite',
            'gemini-flash-latest',
        );
        $this->geminiBaseUrl = 'https://generativelanguage.googleapis.com/v1beta/models/';
    }

    /**
     * crm_proxy — receives AJAX from proctor.js, calls Gemini, returns JSON
     * POST params:
     *   action = 'generate_questions' | 'evaluate_answer'
     *   subject = exam name/subject
     *   question = (for evaluate only) the question asked
     *   answer = (for evaluate only) the student's spoken answer
     *   exam_result_id = result ID
     */
    public function crm_proxy()
    {
        header('Content-Type: application/json');
        $this->request->onlyAllow('post', 'ajax');

        $action = isset($this->request->data['action']) ? $this->request->data['action'] : '';
        $subject = isset($this->request->data['subject']) ? strip_tags($this->request->data['subject']) : 'General Knowledge';
        $examResultId = isset($this->request->data['exam_result_id']) ? (int)$this->request->data['exam_result_id'] : 0;

        if (!$this->geminiKey) {
            echo json_encode(['error' => 'Gemini API key not configured']);
            return;
        }

        if ($action === 'generate_questions') {
            echo json_encode($this->generateVivaQuestions($subject, $examResultId));
        } elseif ($action === 'evaluate_answer') {
            $question = isset($this->request->data['question']) ? strip_tags($this->request->data['question']) : '';
            $answer = isset($this->request->data['answer']) ? strip_tags($this->request->data['answer']) : '';
            echo json_encode($this->evaluateVivaAnswer($subject, $question, $answer, $examResultId));
        } else {
            echo json_encode(['error' => 'Invalid action']);
        }
    }

    private function generateVivaQuestions($subject, $examResultId)
    {
        $prompt = "You are an academic examiner for the subject: \"{$subject}\". " .
                  "Generate exactly 3 distinct oral viva questions to verify a student's understanding. " .
                  "Questions should be specific, not too easy, and test genuine conceptual knowledge. " .
                  "Return ONLY a valid JSON object with this exact format: " .
                  "{\"questions\": [\"Question 1 here\", \"Question 2 here\", \"Question 3 here\"]} " .
                  "Do NOT include any other text, markdown, or explanation.";

        $response = $this->callGemini($prompt);
        if ($response && isset($response['questions'])) {
            return $response;
        }
        // Fallback questions
        return [
            'questions' => [
                "Please explain your understanding of the main concepts in {$subject}.",
                "Describe one important method or technique used in {$subject} and how it works.",
                "What would you consider the most challenging aspect of {$subject} and why?"
            ]
        ];
    }

    private function evaluateVivaAnswer($subject, $question, $answer, $examResultId)
    {
        if (strlen(trim($answer)) < 5) {
            return ['score' => 0, 'feedback' => 'No answer was provided.'];
        }

        $prompt = "You are an academic evaluator for the subject: \"{$subject}\". " .
                  "The student was asked: \"{$question}\". " .
                  "The student answered: \"{$answer}\". " .
                  "Evaluate this answer on a scale of 0-100 based on: accuracy, relevance, and depth. " .
                  "Return ONLY a valid JSON object: {\"score\": NUMBER, \"feedback\": \"One sentence feedback\"} " .
                  "Score 0-30 for wrong/irrelevant, 31-60 for partially correct, 61-100 for good/excellent. " .
                  "Do NOT include any markdown or extra text.";

        $response = $this->callGemini($prompt);
        if ($response && isset($response['score'])) {
            return [
                'score' => min(100, max(0, (int)$response['score'])),
                'feedback' => isset($response['feedback']) ? $response['feedback'] : ''
            ];
        }
        return ['score' => 35, 'feedback' => 'Answer received but could not be automatically scored.'];
    }

    private function callGemini($prompt)
    {
        $payload = json_encode(array(
            'contents' => array(
                array('parts' => array(array('text' => $prompt)))
            ),
            'generationConfig' => array(
                'temperature' => 0.3,
                'maxOutputTokens' => 512,
            )
        ));

        // Try each model in order until one works
        foreach ($this->geminiModels as $model) {
            $url = $this->geminiBaseUrl . $model . ':generateContent?key=' . $this->geminiKey;
            $ch = curl_init($url);
            curl_setopt_array($ch, array(
                CURLOPT_POST => true,
                CURLOPT_POSTFIELDS => $payload,
                CURLOPT_HTTPHEADER => array('Content-Type: application/json'),
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_TIMEOUT => 12,
                CURLOPT_SSL_VERIFYPEER => false,
            ));
            $result = curl_exec($ch);
            $httpCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
            curl_close($ch);

            if ($httpCode === 200 && $result) {
                $data = json_decode($result, true);
                if ($data && isset($data['candidates'][0]['content']['parts'][0]['text'])) {
                    $text = $data['candidates'][0]['content']['parts'][0]['text'];
                    // Clean JSON from possible markdown fences
                    $text = preg_replace('/```json\s*/i', '', $text);
                    $text = preg_replace('/```\s*/i', '', $text);
                    $parsed = json_decode(trim($text), true);
                    if ($parsed) return $parsed;
                }
            }
            // 429 or 503 → try next model, any other error → stop
            if ($httpCode !== 429 && $httpCode !== 503) break;
        }
        return null;
    }
}
