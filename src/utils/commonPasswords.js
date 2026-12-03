// Common long passphrases that must not be accepted as a typed passphrase (plan section 3.6).
// Hand-written list of well-known phrases, keyboard walks, number runs and doubled common passwords:
// it is NOT a breach corpus. Entries are lowercase letters and digits only (see normalizeForList in
// privateKeys.js). Loaded lazily with import() so it stays out of the main bundle.
export const COMMON_PASSWORDS = new Set([
  'passwordpassword', 'password12345678', 'password1234567890', 'passwordpassword1', 'password123456789',
  'iloveyouiloveyou', 'iloveyou12345678', 'iloveyouforever', 'ilovemyfamily1234', 'letmeinletmein',
  'letmein123456789', 'welcome12345678', 'welcomewelcome', 'welcometomyaccount', 'adminadminadmin',
  'administrator123', 'administrator1234', 'adminpassword1234', 'qwertyuiopasdfgh', 'qwertyuiopasdfghjkl',
  'qwertyuiopasdfghjklzxcvbnm', 'qwertyqwertyqwerty', 'qwerty1234567890', 'qwertyuiop1234567890',
  'asdfghjklasdfghjkl', 'asdfghjklqwertyuiop', 'zxcvbnmzxcvbnm', 'zxcvbnmasdfghjklqwertyuiop',
  '1qaz2wsx3edc4rfv', '1q2w3e4r5t6y7u8i', '1q2w3e4r5t6y7u8i9o0p', 'q1w2e3r4t5y6u7i8o9p0',
  'qazwsxedcrfvtgbyhn', '1234567890123456', '12345678901234567', '123456789012345678', '1234567890123456789',
  '12345678901234567890', '123456789123456789', '1234567891234567', '1234512345123451',
  '1111111111111111', '0000000000000000', '1212121212121212', '1234123412341234', '0123456789012345',
  '0123456789abcdef', '0123456789abcdefghij', 'abcdefghijklmnop', 'abcdefghijklmnopqrstuvwxyz',
  'abcdefghijklmnopqrstuvwxyz1234567890', 'abcd1234abcd1234', 'abcabcabcabcabcabc', 'aaaaaaaaaaaaaaaa',
  'correcthorsebatterystaple', 'thequickbrownfox', 'thequickbrownfoxjumpsoverthelazydog',
  'thequickbrownfox1234', 'thisismypassword', 'thisismypassword1', 'thisismypassword123',
  'thisisasecretpassword', 'thisisapassword123', 'mypasswordismypassword', 'mysecretpassword',
  'mysecretpassword1', 'mysecretpassword123', 'mypasswordforx', 'myxthreadpassword', 'xthreaddrafttool',
  'xthreaddrafts123456', 'privatedrafts1234', 'privatedraftspassword', 'privatedraftspassphrase',
  'mypassphrase12345', 'mypassphrase123456', 'mypassphraseispassphrase', 'passphrasepassphrase',
  'secretsecretsecret', 'supersecretpassword', 'supersecretpassword1', 'supersecretpassword123',
  'topsecretpassword', 'topsecretpassword1', 'trustno1trustno1', 'changemechangeme', 'changeme1234567890',
  'changemeplease1234', 'defaultpassword1', 'defaultpassword123', 'testtesttesttesttest', 'testpassword12345',
  'testingtesting1234', 'helloworldhelloworld', 'helloworld1234567', 'helloworldpassword', 'hellohellohellohello',
  'monkeymonkeymonkey', 'dragondragondragon', 'footballfootball', 'baseballbaseball', 'basketballbasketball',
  'superman12345678', 'batman1234567890', 'starwars12345678', 'harrypotter123456', 'pokemon123456789',
  'liverpool12345678', 'manchesterunited', 'ihatemyboss12345', 'iloveyousomuch', 'iloveyou1234567890',
  'sunshinesunshine', 'princessprincess', 'shadowshadowshadow', 'masterofmypassword', 'lordofthering1234',
  'whatever1234567890', 'nothingtoseehere', 'opensesameopensesame', 'abracadabra12345',
  'googlegooglegoogle', 'facebookfacebook', 'twittertwitter123', 'twitterpassword1234', 'xcomxcomxcomxcom',
  'myfirstpassword1', 'mylongpassword1234', 'mylongpassword12345', 'ilovemydog12345678', 'ilovemycat12345678',
  'passwordisapassword', 'passwordforwebsite', 'wordpasswordword', 'p4ssw0rdp4ssw0rd', 'passw0rdpassw0rd',
  'p455w0rdp455w0rd', 'passwordpasswordpassword', 'password1password1', 'password123password123'
])
