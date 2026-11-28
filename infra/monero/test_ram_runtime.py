"""Exercise generated verification logic; never install or restart real services."""
import subprocess
import unittest

from paste_commands import ram_command_for


def verify(tmp_kind="tmpfs", var_kind="tmpfs", writable=True):
    block = ram_command_for("signer")
    marker = 'pid=$(systemctl show seeds-monero-proxy -p MainPID --value)'
    verification = marker + block.split(marker, 1)[1].split('\nSEEDS_MONERO_SIGNER_RAM\n', 1)[0]
    # Stub only the read commands; run the actual generated checks in bash.
    prelude = f'''set -euo pipefail
systemctl() {{ echo 123; }}
nsenter() {{
  local path="${{@: -1}}"
  if [[ "$*" == *findmnt* ]]; then
    if [[ "$path" == /tmp ]]; then
      printf '/tmp {tmp_kind}\\n'
    else
      printf '/var/tmp {var_kind}\\n'
    fi
  else
    return {0 if writable else 1}
  fi
}}
'''
    return subprocess.run(["bash"], input=prelude + verification, text=True,
                          capture_output=True, timeout=10)


class RamRuntimeChecks(unittest.TestCase):
    def test_reported_ext4_state_cannot_pass(self):
        result = verify(tmp_kind="ext4")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("STOP: /tmp is not its own RAM mount", result.stderr)
        self.assertNotIn("active; private request storage verified", result.stdout)

    def test_var_tmp_disk_fallback_cannot_pass(self):
        result = verify(var_kind="ext4")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("STOP: /var/tmp is not its own RAM mount", result.stderr)

    def test_unwritable_ram_cannot_pass(self):
        result = verify(writable=False)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("STOP: gateway cannot write /tmp", result.stderr)

    def test_both_private_writable_ram_mounts_pass(self):
        result = verify()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("/tmp: private RAM mount verified and writable.", result.stdout)
        self.assertIn("/var/tmp: private RAM mount verified and writable.", result.stdout)
        self.assertIn("signer: active; private request storage verified in RAM.", result.stdout)


if __name__ == "__main__":
    unittest.main()