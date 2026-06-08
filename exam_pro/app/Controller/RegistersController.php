<?php
App::uses('CakeEmail', 'Network/Email');
App::uses('SimplePasswordHasher', 'Controller/Component/Auth');

class RegistersController extends AppController
{
    public $components = array('CustomFunction', 'RequestHandler');
    var $helpers = array('Captcha');

    public function beforeFilter()
    {
        parent::beforeFilter();
        if ($this->frontRegistration == 0)
            return $this->redirect(array('controller' => '', 'action' => 'index'));
    }

    public function captcha()
    {
        $this->autoRender = false;
        $this->layout = 'ajax';
        if (!isset($this->Captcha)) { //if Component was not loaded through $components array()
            $this->Captcha = $this->Components->load('Captcha', array(
                'width' => 150,
                'height' => 50,
                'theme' => 'random', //possible values : default, random ; No value means 'default'
            )); //load it
        }
        $this->Captcha->create();
    }

    public function index()
    {
        $this->Captcha = $this->Components->load('Captcha', array('captchaType' => $this->captchaType, 'jquerylib' => false, 'modelName' => 'Register', 'fieldName' => 'captcha')); //load it
        if (!isset($this->Captcha)) {
            //if Component was not loaded throug $components array()
            $this->Captcha = $this->Components->load('Captcha'); //load it
        }
        $this->loadModel('Group');
        $this->set('group_id', $this->Group->find('list', array('fields' => array('id', 'group_name'))));
        if (isset($this->request->data['Register']['captcha'])) {
            $plainPassword = $this->request->data['Register']['password'];
            if ($this->request->data['Register']['captcha'] == $this->Captcha->getVerCode()) {
                if ($this->request->is('post')) {
                    try {
                        if (is_array($this->request->data['StudentGroup']['group_name'])) {
                            $passwordHasher = new SimplePasswordHasher(array('hashType' => 'sha256'));
                            $password = $this->request->data['Register']['password'];
                            $this->request->data['Register']['password'] = $passwordHasher->hash($password);
                            
                            $this->loadModel('Configuration');
                            $config = $this->Configuration->findById(1);
                            $email_notification = $config['Configuration']['email_notification'];
                            $guest_login = $config['Configuration']['guest_login'];
                            
                            if ($email_notification == 0) {
                                $this->request->data['Register']['reg_code'] = "";
                                $this->request->data['Register']['reg_status'] = "Done";
                                if ($guest_login == 1) {
                                    $this->request->data['Register']['status'] = "Pending";
                                } else {
                                    $this->request->data['Register']['status'] = "Active";
                                }
                            } else {
                                $this->request->data['Register']['reg_code'] = $this->CustomFunction->generate_rand();
                                $this->request->data['Register']['reg_status'] = "Live";
                                unset($this->request->data['Register']['status']);
                            }
                            $this->request->data['Register']['renewal_date'] = $this->currentDate;
                            if ($this->Register->save($this->request->data)) {
                                $this->loadModel('StudentGroup');
                                $this->request->data['StudentGroup']['student_id'] = $this->Register->id;
                                if (is_array($this->request->data['StudentGroup']['group_name'])) {
                                    foreach ($this->request->data['StudentGroup']['group_name'] as $key => $value) {
                                        $this->StudentGroup->create();
                                        $this->request->data['StudentGroup']['group_id'] = $value;
                                        $this->StudentGroup->save($this->request->data);
                                    }
                                }
                                $studentName = $this->request->data['Register']['name'];
                                $code = $this->request->data['Register']['reg_code'];
                                $email = $this->request->data['Register']['email'];
                                $mobileNo = $this->request->data['Register']['phone'];
                                $rand1 = $this->CustomFunction->generate_rand(35);
                                $rand2 = rand();
                                $url = "$this->siteDomain/crm/Emailverifications/emailcode/$code/$rand1/$rand2";
                                $siteName = $this->siteName;
                                $siteEmailContact = $this->siteEmailContact;
                                if ($this->emailNotification) {
                                    /* Send Email */
                                    $this->loadModel('Emailtemplate');
                                    $emailTemplateArr = $this->Emailtemplate->findByType('SRN');
                                    if ($emailTemplateArr['Emailtemplate']['status'] == "Published") {
                                        $message = eval('return "' . addslashes($emailTemplateArr['Emailtemplate']['description']) . '";');
                                        $Email = new CakeEmail();
                                        $Email->transport($this->emailSettype);
                                        if ($this->emailSettype == "Smtp")
                                            $Email->config(array('host' => $this->emailHost, 'port' => $this->emailPort, 'username' => $this->emailUsername, 'password' => $this->emailPassword, 'timeout' => 90));
                                        $Email->from(array($this->siteEmail => $this->siteName));
                                        $Email->to($email);
                                        $Email->template('default');
                                        $Email->emailFormat('html');
                                        $Email->subject($emailTemplateArr['Emailtemplate']['name']);
                                        $Email->send($message);
                                    }
                                    /* End Email */
                                }
                                if ($this->smsNotification) {
                                    /* Send Sms */
                                    $this->loadModel('Smstemplate');
                                    $smsTemplateArr = $this->Smstemplate->findByType('SRN');
                                    if ($smsTemplateArr['Smstemplate']['status'] == "Published") {
                                        $url = "$this->siteDomain";
                                        $message = eval('return "' . addslashes($smsTemplateArr['Smstemplate']['description']) . '";');

                                        $this->CustomFunction->sendSms($mobileNo, $message, $this->smsSettingArr);
                                    }
                                    /* End Sms */
                                }
                                if ($email_notification == 0) {
                                    if ($guest_login == 1) {
                                        $this->Session->setFlash(__('Registration completed successfully. Please wait for admin approval to activate your account.'), 'flash', array('alert' => 'success'));
                                    } else {
                                        $this->Session->setFlash(__('Registration completed successfully. You can now login.'), 'flash', array('alert' => 'success'));
                                    }
                                    return $this->redirect(array('crm' => true, 'controller' => 'Users', 'action' => 'login'));
                                } else {
                                    CakeLog::debug("Verification Code for student {$email}: {$code}. Direct URL: {$url}");
                                    $this->Session->setFlash(__('A verification Code sent to your Email inbox or Spam. For development, your code is: ' . $code), 'flash', array('alert' => 'success'));
                                    return $this->redirect(array('crm' => true, 'controller' => 'Emailverifications', 'action' => 'index'));
                                }
                            }
                            $this->request->data['Register']['password'] = $plainPassword;
                        } else {
                            $this->Session->setFlash(__('Please select any group'), 'flash', array('alert' => 'danger'));
                        }
                    } catch (Exception $e) {
                        $this->Session->setFlash($e->getMessage(), 'flash', array('alert' => 'danger'));
                    }
                }
            } else {
                $this->Session->setFlash(__('Invalid Security Code'), 'flash', array('alert' => 'danger'));
            }
        }
    }

    public function rest_save()
    {
        $message = __('Invalid Post');
        $status = false;
        if ($this->request->is('post')) {
            try {
                if (isset($this->request->data['responses']) && strlen($this->request->data['responses']['group_name']) > 0) {
                    $responseArr = $this->request->data['responses'];
                    $plainPassword = $responseArr['password'];
                    $passwordHasher = new SimplePasswordHasher(array('hashType' => 'sha256'));
                    $password = $responseArr['password'];
                    $responseArr['password'] = $passwordHasher->hash($password);
                    $this->loadModel('Configuration');
                    $config = $this->Configuration->findById(1);
                    $email_notification = $config['Configuration']['email_notification'];
                    $guest_login = $config['Configuration']['guest_login'];
                    
                    if ($email_notification == 0) {
                        $responseArr['reg_code'] = "";
                        $responseArr['reg_status'] = "Done";
                        if ($guest_login == 1) {
                            $responseArr['status'] = "Pending";
                        } else {
                            $responseArr['status'] = "Active";
                        }
                    } else {
                        $responseArr['reg_code'] = $this->CustomFunction->generate_rand();
                        $responseArr['reg_status'] = "Live";
                        unset($responseArr['status']);
                    }
                    $responseArr['renewal_date'] = $this->currentDate;
                    if ($this->Register->save($responseArr)) {
                        $this->loadModel('StudentGroup');
                        $studentGroupArr['student_id'] = $this->Register->id;
                        $groupArr = explode(",", $responseArr['group_name']);
                        foreach ($groupArr as $key => $value) {
                            $this->StudentGroup->create();
                            $studentGroupArr['group_id'] = $value;
                            $this->StudentGroup->save($studentGroupArr);
                        }
                        $studentName = $responseArr['name'];
                        $code = $responseArr['reg_code'];
                        $email = $responseArr['email'];
                        $mobileNo = $responseArr['phone'];
                        $rand1 = $this->CustomFunction->generate_rand(35);
                        $rand2 = rand();
                        $url = "$this->siteDomain/crm/Emailverifications/emailcode/$code/$rand1/$rand2";
                        $siteName = $this->siteName;
                        $siteEmailContact = $this->siteEmailContact;
                        if ($this->emailNotification) {
                            /* Send Email */
                            $this->loadModel('Emailtemplate');
                            $emailTemplateArr = $this->Emailtemplate->findByType('SRN');
                            if ($emailTemplateArr['Emailtemplate']['status'] == "Published") {
                                $message = eval('return "' . addslashes($emailTemplateArr['Emailtemplate']['description']) . '";');
                                $Email = new CakeEmail();
                                $Email->transport($this->emailSettype);
                                if ($this->emailSettype == "Smtp")
                                    $Email->config(array('host' => $this->emailHost, 'port' => $this->emailPort, 'username' => $this->emailUsername, 'password' => $this->emailPassword, 'timeout' => 90));
                                $Email->from(array($this->siteEmail => $this->siteName));
                                $Email->to($email);
                                $Email->template('default');
                                $Email->emailFormat('html');
                                $Email->subject($emailTemplateArr['Emailtemplate']['name']);
                                $Email->send($message);
                            }
                            /* End Email */
                        }
                        if ($this->smsNotification) {
                            /* Send Sms */
                            $this->loadModel('Smstemplate');
                            $smsTemplateArr = $this->Smstemplate->findByType('SRN');
                            if ($smsTemplateArr['Smstemplate']['status'] == "Published") {
                                $url = "$this->siteDomain";
                                $message = eval('return "' . addslashes($smsTemplateArr['Smstemplate']['description']) . '";');

                                $this->CustomFunction->sendSms($mobileNo, $message, $this->smsSettingArr);
                            }
                            /* End Sms */
                        }
                        if ($email_notification == 0) {
                            $message = __('Registration completed successfully');
                        } else {
                            $message = __('A verification Code send to your Email inbox or Spam');
                            CakeLog::debug("REST Verification Code for student {$email}: {$code}. Direct URL: {$url}");
                        }
                        $status = true;
                    } else {
                        $errors = $this->Register->validationErrors;
                        if (count($errors) == 1 && isset($errors['StudentsPhoto'])) {
                            $errors1 = array_shift($errors);
                            $errors2 = array_shift($errors1);
                            $errors3 = array_shift($errors2);
                            $errors4 = array_shift($errors3);
                        } else {
                            $errors2 = array_shift($errors);
                            $errors4 = array_shift($errors2);
                        }
                        $message = ($errors4);
                        $status = false;
                    }
                } else {
                    $message = __('Please select any group');
                    $status = false;
                }
            } catch (Exception $e) {
                $message = $e->getMessage();
                if ($message == "Could not send email.") {
                    $status = true;
                } else {
                    $status = false;
                }
            }
        } else {
            $message = __('GET request not allowed!');
            $status = false;
        }
        $this->set(compact('status', 'message'));
        $this->set('_serialize', array('status', 'message'));
    }
    public function rest_group(){
        $message = __('Invalid Post');
        $status = false;
        try{
            $this->loadModel('Group');
            $this->set('group', $this->Group->find('list', array('fields' => array('id', 'group_name'))));
            $message=__('Group fetch successfully');
            $status=true;
        }
        catch (Exception $e) {
            $message = $e->getMessage();
            $status = false;
        }
        $this->set(compact('status', 'message'));
        $this->set('_serialize', array('status', 'message','group'));

    }
}
