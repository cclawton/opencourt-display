# Operations and Pi management

Build and test from infra with npm test. Use separate CDK apps with
--app "node dist/bin/operations.js" and --app "node dist/bin/pi-management.js".
Review synth and diff for each. Confirm the target account and billing email
before deploying. Use the existing club, stage and owner tags. For operations
supply the control API function name without its -control-api suffix as
ResourcePrefix, the DeviceConfigBaseUrl stack output and the comma-separated
DeviceIds from the private inventory. Confirm the SNS email subscription.
Verify two hourly runs, the four alarm states and a successful monitor invocation.
The monitor sends exception emails. It uses a separate incident table and
never writes to the application tables. The existing budget handles cost alerts.

For Pi management, verify the account's hybrid tier and Session Manager costs
before enabling paid features. Use the ActivationRole output to create one
short-lived single-registration activation per Pi at installation time.
Keep activation credentials out of Git, logs and shell history. Check the
OS and CPU architecture on each Pi and use the current AWS hybrid Linux
installation procedure for that architecture in Sydney. Verify the installer
signature before registration.

https://docs.aws.amazon.com/systems-manager/latest/userguide/hybrid-multicloud-ssm-agent-install-linux.html

Start with one Pi. Verify the agent is active and the managed node is Online.
Test a read-only command and verify the kiosk still renders and updates.
Confirm reconnect after a scheduled power cycle before repeating on other Pis.
Restrict operator access to the enrolled nodes. If registration fails, stop
the agent, deregister the affected node and remove its activation.

