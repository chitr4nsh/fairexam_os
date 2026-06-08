<?php
App::uses('CakeTime', 'Utility');
class AjaxcontentsController extends AppController
{
    public function beforeFilter()
    {
        parent::beforeFilter();
        $this->authenticate();
    }

    public function crm_examwarning($id)
    {
        $this->layout = null;
        $this->loadModel('ExamWarn');
        $navigateCount = $this->ExamWarn->find('count', array('conditions' => array('exam_result_id' => $id)));
        $navigateCount++;
        if ($navigateCount > $this->tolranceCount) {
            print "Yes";
            exit(0);
        } else {
            $recordArr = array('ExamWarn' => array('exam_result_id' => $id));
            $this->ExamWarn->create();
            $this->ExamWarn->save($recordArr);
            // Also log as cheat event
            $this->_saveCheatLog($id, 'tab_switch', 'Student navigated away from exam window (warning ' . $navigateCount . '/' . $this->tolranceCount . ')');
        }
    }

    public function crm_examclose($id)
    {
        $this->layout = 'exam';
        $this->loadModel('Exam');
        $examArr = $this->Exam->find('first', array(
            'joins' => array(array('table' => 'exam_results', 'alias' => 'ExamResult', 'type' => 'Left', 'conditions' => array('Exam.id=ExamResult.exam_id'))),
            'conditions' => array('ExamResult.id' => $id)
        ));
        $this->set('UserArr', $this->userValue);
        $this->set('id', $id);
        if ($examArr['Exam']['finish_result']) {
            $this->Session->setFlash(__('You can find your result here.'), 'flash', array('alert' => 'success'));
            $controller = 'Results';
            $action = 'view';
        } else {
            $this->Session->setFlash(__('Thanks for given the exam.'), 'flash', array('alert' => 'success'));
            $controller = 'Exams';
            $action = 'index';
        }
        $this->set('controller', $controller);
        $this->set('action', $action);
    }

    /**
     * crm_logcheat — Save a cheat event from the AI proctoring engine
     * POST: event_type, details, exam_result_id
     */
    public function crm_logcheat()
    {
        $this->autoRender = false;
        $this->layout = null;
        header('Content-Type: application/json');

        if (!$this->request->is('post')) {
            echo json_encode(['status' => false, 'message' => 'POST only']);
            return;
        }

        $examResultId = isset($this->request->data['exam_result_id']) ? (int)$this->request->data['exam_result_id'] : 0;
        $eventType    = isset($this->request->data['event_type']) ? strip_tags($this->request->data['event_type']) : '';
        $details      = isset($this->request->data['details'])    ? strip_tags($this->request->data['details'])    : '';

        if (!$examResultId || !$eventType) {
            echo json_encode(['status' => false, 'message' => 'Missing params']);
            return;
        }

        $studentId = $this->userValue['Student']['id'];
        $saved = $this->_saveCheatLog($examResultId, $eventType, $details, $studentId);

        // Update cheat_score on exam_results
        $this->loadModel('Result');
        $resultRow = $this->Result->findById($examResultId);
        if ($resultRow) {
            $newScore = (int)($resultRow['Result']['cheat_score'] ?? 0) + 1;
            $this->Result->save(array('id' => $examResultId, 'cheat_score' => $newScore));
        }

        echo json_encode(['status' => $saved, 'message' => $saved ? 'Logged' : 'Failed']);
    }

    /**
     * crm_vivalog — Save AI Viva results
     * POST: exam_result_id, viva_data (JSON), viva_score, viva_verdict
     */
    public function crm_vivalog()
    {
        $this->autoRender = false;
        $this->layout = null;
        header('Content-Type: application/json');

        if (!$this->request->is('post')) {
            echo json_encode(['status' => false]);
            return;
        }

        $examResultId = isset($this->request->data['exam_result_id']) ? (int)$this->request->data['exam_result_id'] : 0;
        $vivaScore    = isset($this->request->data['viva_score'])    ? (int)$this->request->data['viva_score']    : 0;
        $vivaVerdict  = isset($this->request->data['viva_verdict'])  ? $this->request->data['viva_verdict']        : 'Fail';
        $vivaDataJson = isset($this->request->data['viva_data'])     ? $this->request->data['viva_data']           : '[]';

        $vivaData = json_decode($vivaDataJson, true);
        if (!is_array($vivaData)) $vivaData = [];

        $studentId = $this->userValue['Student']['id'];
        $now = date('Y-m-d H:i:s');

        $record = array(
            'exam_result_id' => $examResultId,
            'student_id'     => $studentId,
            'viva_verdict'   => $vivaVerdict,
            'total_viva_score' => $vivaScore,
            'triggered_by'   => 'AI Proctor (multi-violation)',
            'created'        => $now,
        );

        foreach (array(0, 1, 2) as $i) {
            $n = $i + 1;
            $record['question_' . $n] = isset($vivaData[$i]['q']) ? $vivaData[$i]['q'] : '';
            $record['answer_' . $n]   = isset($vivaData[$i]['a']) ? $vivaData[$i]['a'] : '';
            $record['score_' . $n]    = isset($vivaData[$i]['score']) ? (int)$vivaData[$i]['score'] : 0;
        }

        // Save using raw query since ExamVivaLog model may not exist yet
        $db = $this->Result->getDataSource();
        $db->execute("INSERT INTO exam_viva_logs (exam_result_id, student_id, question_1, answer_1, score_1, question_2, answer_2, score_2, question_3, answer_3, score_3, total_viva_score, viva_verdict, triggered_by, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            array('params' => array(
                $examResultId, $studentId,
                $record['question_1'], $record['answer_1'], $record['score_1'],
                $record['question_2'], $record['answer_2'], $record['score_2'],
                $record['question_3'], $record['answer_3'], $record['score_3'],
                $vivaScore, $vivaVerdict, $record['triggered_by'], $now
            ))
        );

        // Update exam_results viva flags
        $this->loadModel('Result');
        $this->Result->save(array('id' => $examResultId, 'viva_held' => '1', 'viva_score' => $vivaScore));

        echo json_encode(['status' => true, 'message' => 'Viva log saved']);
    }

    /**
     * Internal helper: save a cheat log entry
     */
    private function _saveCheatLog($examResultId, $eventType, $details, $studentId = null)
    {
        if (!$studentId) $studentId = $this->userValue['Student']['id'];
        $now = date('Y-m-d H:i:s');
        try {
            $this->loadModel('Result');
            $db = $this->Result->getDataSource();
            $db->execute(
                "INSERT INTO exam_cheat_logs (exam_result_id, student_id, event_type, event_time, details, created) VALUES (?, ?, ?, ?, ?, ?)",
                array('params' => array($examResultId, $studentId, $eventType, $now, $details, $now))
            );
            return true;
        } catch (Exception $e) {
            return false;
        }
    }
}

