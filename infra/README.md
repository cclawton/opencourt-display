# AWS control plane

This package defines the deliberately small AWS control plane selected in [`docs/ARCHITECTURE.md`](../docs/ARCHITECTURE.md).

The first stack contains:

- a DynamoDB on-demand table keyed by `deviceId`;
- a 128 MB ARM Lambda with reserved concurrency of ten;
- an anonymous read-only Function URL at `/devices/{deviceId}/config`;
- Google ID-token protected committee routes for programme reads and display actions;
- a Cognito Essentials user pool for passwordless SMS or email codes to at most five competition convenors;
- revocable 90-day browser sessions backed by an encrypted, on-demand DynamoDB table with automatic TTL expiry;
- a private S3 bucket and CloudFront distribution for the static control room;
- an authenticated image registry with short-lived, checksum-bound direct uploads to the same private bucket; and
- a retained DynamoDB audit table for every authenticated display change; and
- a retained generic content table that keeps slideshow and still-image definitions separate from device state.
- ETag/`If-None-Match` support for one-minute Pi polling; and
- a 14-day CloudWatch operations dashboard using standard Lambda health metrics, with JSON logs limited to application errors and system warnings; and
- an AWS Budget with actual-cost notifications at USD $1, $5 and $10, conservatively scoped to the Lambda, DynamoDB and CloudWatch service families used by the control plane.

The public device route is still read-only. A Google Identity Services ID token for a committee administrator or a Cognito SMS/email OTP for a configured convenor establishes a 90-day control-room session. Identity credentials are verified server-side and never persisted. The browser stores only the random, revocable session token; the Pi stores no committee credential. Convenor sessions can read content and display state, show existing content, edit or restore schedules, and refresh a display. The API denies content-library and user-management writes for that role.

Admin routes are:

- `GET /admin/content` to list ready slideshows and still images.
- `POST /admin/content` and `PUT /admin/content/{contentId}` to create/edit Google Slides entries.
- `POST /admin/content/images/uploads` and `POST /admin/content/{contentId}/complete` to create or replace verified JPEG/PNG entries.
- `DELETE /admin/content/{contentId}` to delete unused content. The API refuses to delete the content currently shown on a display.
- `GET /admin/devices/{deviceId}`
- `POST /admin/devices/{deviceId}/actions` with `show_content` or `refresh` for the current control room. Legacy programme/image actions remain during migration and rollback.
- `GET`, `POST` and `DELETE /admin/convenors[/<username>]` for Google administrators to manage the five-user convenor list.
- An optional authenticated administrator extension hook for separately packaged club tools.

Convenors can request a Cognito passwordless code by SMS or email. SMS delivery uses AWS End User Messaging and email delivery uses Amazon SES. Both channels remain sandboxed until their respective production-access requests are approved. In the pilot, SMS can reach verified destination numbers and SES can send only from and to verified identities. Keep the account messaging spend limits and stack budget alerts low.

Cognito generates an eight-digit passwordless OTP and does not provide a code-length setting. The OTP is required only when establishing a new OpenCourt session; the resulting revocable application session lasts 90 days on that browser.

Email OTP is enabled in two deployments so Cognito never points at an unverified sender:

1. Deploy with `EnableConvenorEmailOtp=false` and provide `EmailOtpSender`, `EmailOtpSandboxRecipientOne`, and `EmailOtpSandboxRecipientTwo`. Each address receives an SES verification link.
2. After the sender and each recipient who will use email report `SUCCESS`, deploy again with `EnableConvenorEmailOtp=true` using the same parameter values. Do not add an email attribute to a convenor until that recipient is verified while SES remains sandboxed.

Keep support case numbers, verification results and recipient/account status in the club’s private operational records. Check approval and verification in the target account before enabling either delivery channel.

The browser then offers each convenor the delivery methods present on their Cognito record. The public convenor list exposes only the name, opaque username, and available method names; email addresses and phone numbers remain restricted to an authenticated administrator.



S3 remains private and has no anonymous write path; the browser receives a signed URL for one specific object, checksum and content type. The displayed image URL is public through CloudFront because a clubhouse Pi must download it without storing committee credentials. Replacements use versioned object keys so an active display never loses its last-known-good image.

## Local verification

```bash
npm install
npm test
npm run build
npm run synth
```

## Deployment guardrails

Deployment requires an explicit billing-alert email:

```bash
npx cdk deploy \
  --parameters BillingAlertEmail=owner@example.com \
  --parameters ClubSlug=example-club \
  --parameters DeploymentStage=pilot \
  --parameters DeploymentOwner=personal-pilot \
  --parameters GoogleOAuthClientId=YOUR_WEB_CLIENT_ID \
  --parameters CommitteeAdminEmails=committee@example.com
```

Do not deploy until the target AWS account and region have been confirmed. After deployment, seed the table with an approved device configuration, test the read-only endpoint and only then place its HTTPS URL in the Pi's private `/var/lib/opencourt/remote.json` bootstrap file.

The parameters keep resource names and ownership tags portable. The application stack has termination protection, the table is retained and deletion-protected, and the Lambda error logs expire after 14 days. Bootstrap with termination protection as well. See [MIGRATION.md](MIGRATION.md) for the later move to a club-owned AWS account and [`docs/OPERATIONS.md`](../docs/OPERATIONS.md) for pilot monitoring and review.

The initial service-family budget filter covers Lambda, DynamoDB, CloudWatch, S3 and CloudFront. In a shared account it can still include another workload using one of those services. Activate the `Application` user-defined cost-allocation tag when it becomes available in Billing, then replace this transitional filter with `user:Application$OpenCourt Display`. AWS may take up to 24 hours to make a newly applied tag available for activation.

Reserved Lambda concurrency is capped at ten. Reserved concurrency itself has no additional charge; OpenCourt continues to pay only for requests and execution duration actually consumed. The cap was raised from five after three synchronous requests were throttled during concurrent browser testing and a convenor login. The higher cap accommodates the two display devices, several users and release tests while retaining a conservative ceiling.

The operations dashboard uses five standard Lambda metrics and adds no custom metrics or synthetic traffic. AWS currently includes three custom dashboards with up to 50 metrics each in the CloudWatch free tier. Routine successful polls are visible as aggregate invocations rather than log entries. Lambda platform logs below warning and application logs below error are suppressed, keeping the 14-day log group useful for investigation without recording every request.

The image feature adds no server or always-on process: it reuses the existing private S3 bucket, CloudFront distribution and on-demand Lambda. Its variable usage is limited to stored image bytes, upload/download requests, a small DynamoDB metadata item and CloudFront transfer. Pending uploads are never listed as selectable. CloudTrail S3 data events can be enabled later if the club needs object-level audit logs, but they are omitted from the tiny-club default to avoid unnecessary logging cost; display changes themselves remain in the retained audit table.

Club-specific editors and their data resources are supplied by a private deployment composition, not the generic stack. The stack accepts an optional API entry, import aliases and resource callback; the callback receives the original stack scope so retained resource identities can be preserved. Existing installations with private extensions must use that private composition and its backup/restore wrapper. Never deploy the generic template over an existing extension installation without reviewing the complete resource changes.

The table-name placeholders below must be replaced with the target stack outputs: `DeviceConfigTableName`, `ProgrammeTableName`, `AssetTableName` and `ContentTableName`. The input path is illustrative; use the operator’s approved private seed file, never a committed club backup.

The initial seed is a local administrative action, not a public API. After deploying the updated stack, migrate the retained device/programme/image records into the content table:

```bash
npm run seed -- \
  --table DEVICE_TABLE_FROM_STACK_OUTPUTS \
  --file examples/honours-board-tv.json \
  --region ap-southeast-2

npm run seed-programmes -- \
  --table PROGRAMME_TABLE_FROM_STACK_OUTPUTS \
  --file /secure/path/approved-programmes.json \
  --region ap-southeast-2

npm run migrate-content -- \
  --device-table DEVICE_TABLE_FROM_STACK_OUTPUTS \
  --programme-table PROGRAMME_TABLE_FROM_STACK_OUTPUTS \
  --asset-table ASSET_TABLE_FROM_STACK_OUTPUTS \
  --content-table CONTENT_TABLE_FROM_STACK_OUTPUTS \
  --device-id honours-board-tv \
  --region ap-southeast-2
```

The migration seeds the eight existing Google Slides plus the local Honours Board image. It is safe to rerun: existing content IDs are skipped. The command rejects unsafe provider URLs and uses conditional writes so it does not overwrite committee edits.

## Static control-room deployment

After the CDK stack is deployed and the web application has been built, publish the static site with:

```bash
npm run deploy:static -- --google-client-id YOUR_WEB_CLIENT_ID
```

The script reads the stack outputs, writes a temporary runtime configuration, uploads the Vite assets to the private bucket, sets short caching for the HTML and runtime configuration, invalidates CloudFront and restores the local placeholder file. The site uses an S3 origin access control; the bucket is never public. CloudFront security response headers include CSP, HSTS, `X-Frame-Options` and `X-Content-Type-Options`.

The static build includes public files from the repository, including the Heatherdale Tennis Club banner artwork. The interface requests Calibri first and uses Carlito, Segoe UI, Arial and the platform sans-serif as fallbacks when Calibri is unavailable. These reproducible site assets are restored by checking out the intended Git revision and rerunning this deployment; the private AWS data backup intentionally does not duplicate them.

## Weekly display schedule

The control room stores an independent weekly schedule for each display. The Schedule tab names the schedule currently being edited and lets the user switch TVs without returning to Displays. Each schedule has an `Australia/Melbourne` timezone, an all-other-times fallback item, and non-overlapping day/time entries. The Pi evaluates its downloaded schedule locally on its regular poll loop, so a downloaded timetable continues to switch content during a cloud outage.

After deployment, seed the retained legacy timetable only after confirming the nine content titles are present. It uses **Honours Board** as the fallback and activates schedule mode:

```bash
npm run seed-legacy-schedule -- \
  --device-table DEVICE_TABLE_FROM_STACK_OUTPUTS \
  --content-table CONTENT_TABLE_FROM_STACK_OUTPUTS \
  --device-id honours-board-tv \
  --region ap-southeast-2
```

The seed writes a strictly newer device revision and is intentionally not idempotent. Run it once, then use the Schedule page for future edits.

Test deployments (`DeploymentStage=test`) reuse the supplied SES email identities already verified in the same account and region. They do not create, verify or own duplicate identities. Pilot/production retain their original SES resources. `EnableConvenorEmailOtp=true` remains a separate explicit choice after verification; it is not enabled automatically for test stacks.

### Display names

Administrators can rename a display from Displays. The control room uses the saved name, then the configured name, then the stable device ID. Duplicate names are allowed and distinguished by device ID. Names are trimmed and must contain 1–80 UTF-16 code units without control or formatting characters. The rename and audit record are saved together without changing playback or the polling ETag.
