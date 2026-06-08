<?php
/**
 * FairExam OS — Database Configuration Template
 * Copy this file to database.php and fill in your credentials
 * DO NOT commit database.php to git
 */
class DATABASE_CONFIG {
    public $default = array(
        'datasource' => 'Database/Mysql',
        'persistent' => false,
        'host'       => 'localhost',
        'login'      => 'YOUR_DB_USERNAME',
        'password'   => 'YOUR_DB_PASSWORD',
        'database'   => 'tameasy_exam_pro',
        'prefix'     => '',
        'encoding'   => 'utf8',
    );
}
