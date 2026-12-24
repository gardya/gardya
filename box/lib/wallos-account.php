<?php
// Run by box/install.sh inside the Wallos container, as www-data, from /var/www/html, before Caddy opens Wallos to the
// network: php -r '<this file without its first line>' USER LANGUAGE CURRENCY < password
// Creates the household account when Wallos has none: its first account is the administrator, and without this it would
// belong to the first visitor. Uses Wallos's own registration function. Prints « created », or « exists » and changes nothing.
[, $name, $language, $currency] = $argv;
$password = trim(stream_get_contents(STDIN));
if (strlen($password) < 16) { fwrite(STDERR, "no password given\n"); exit(1); }

// The web server starts after the database is created and migrated: wait for it.
for ($i = 0; !($s = @fsockopen('127.0.0.1', 80, $errno, $error, 1)); $i++) {
    if ($i >= 60) { fwrite(STDERR, "Wallos did not start\n"); exit(1); }
    sleep(1);
}
fclose($s);

$db = new SQLite3('db/wallos.db', SQLITE3_OPEN_READWRITE);
$db->enableExceptions(true);
$db->busyTimeout(5000);
if ((int) $db->querySingle('SELECT COUNT(*) FROM user') > 0) { echo "exists\n"; exit(0); }

require_once 'includes/register_user.php';
$db->exec('BEGIN IMMEDIATE'); // all or nothing: never an account whose password nobody knows
$r = wallos_register_user($db, [
    'username' => $name, 'email' => "$name@hearthold.invalid", 'password' => $password, 'confirm_password' => $password,
    'main_currency' => $currency, 'language' => $language,
]);
if ($r['errors']) { fwrite(STDERR, implode(', ', $r['errors']) . "\n"); exit(1); }
$db->exec('COMMIT');
echo "created\n";
