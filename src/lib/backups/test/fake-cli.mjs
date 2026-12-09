// A stand-in for `ri` in tests of askBackupCli: answers `backup <args> --json`
// with what it was asked, hangs on `hang`, and fails on `fail`.
const args = process.argv.slice(2);
if (args.includes('hang')) setTimeout(() => {}, 60_000);
else if (args.includes('fail')) {
  console.error('Error: something broke');
  process.exit(1);
} else {
  console.log('a line of logging first');
  console.log(JSON.stringify({ ok: true, args, cwd: process.cwd(), home: process.env.RI_ROOT }));
}
