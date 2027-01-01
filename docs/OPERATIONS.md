# Pilot operations

OpenCourt keeps operational monitoring deliberately small. The control room is the fleet view: it shows requested content separately from each TV's last reported revision, connection time, system details and network address. CloudWatch is the service view: the deployment’s operations dashboard graphs API traffic, errors, throttles, p95 duration and maximum concurrency over 14 days.

The display selector shows three cards per row from 1024 CSS pixels, two from
640 pixels, and one on narrower screens. Display names can wrap. Administrators can rename a display in the control room. Its stable device ID keeps credentials, content and schedules attached.

## Make legacy artwork portable

A filename such as `poster.png` is a file on a device, not a link to the
website. New or replacement players won't have it unless it was provisioned
there. Shared images must be hosted uploads with a checksum, size and dimensions.
OpenCourt blocks new selections and schedule or slideshow saves that reference
unverified images; it does not guess a URL from a filename.

1. Obtain the original JPEG or PNG (or an approved replacement). If you can't
   obtain it, choose different hosted content for the new display. Don't delete
   a working display's files or clear its cache just to test this.
2. Sign in as an administrator. Under **Content**, find the existing item marked
   **Not portable** and use **Replace** to upload the file. Replace preserves the
   item ID and doesn't swap the source until the upload passes verification.
3. Under **Displays**, choose the migrated item and click **Show on TV**.
   Alternatively, **Refresh TV** picks it up if that image is already the TV's
   manual library selection. If the image was used in a slideshow, edit and save
   that slideshow with the same ordered images first. Re-save affected schedules
   with their existing fallback and time slots: schedules and slideshows store
   source snapshots, so a library replacement alone doesn't update those copies.
   If a TV is already set to a saved slideshow, select it again after saving.
4. **Pending** means the player hasn't reported the requested revision. **Failed**
   means the player reported that it couldn't prepare it and will retry; a
   running player keeps its last known-good content. A matching report is not proof
   of what the screen shows. Check the last connection time and confirm visually.
   Older players can report a revision but can't report preparation failures.

Existing device configurations, local fallback files and downloaded caches are
not rewritten by this workflow. A named device-local fallback remains usable
only on devices explicitly provisioned with that file under their player content
directory. On a fresh appliance, supply any device-local defaults separately or
use hosted content before assigning it a copied schedule. The first hosted load
requires network access; after the player verifies and caches it, it can replay
offline. Test a replacement with a known-good starting configuration, then check
the migrated image on screen and again after an offline restart. Follow
[display recovery](DISPLAY_RECOVERY.md) for physical and cursor acceptance.

For local reproduction without a Pi, run `npm --prefix infra test` and
`python3 -m unittest discover -s tests -p test_portable_artwork.py` from the project
root. The Python test starts without an artwork cache and uses a fake HTTPS client
and browser process; it verifies files, revision reports and the player URL, not
physical rendering.

## Club installation check

After each Pi has been powered at the club:

1. Open **Displays** in the control room and confirm both **Honours Board TV** and **Kitchen TV** have connected within the last few minutes.
2. Open each TV's information panel and confirm its expected hostname, network address and software details.
3. Confirm **Requested content** matches the schedule, the player has reported the requested revision, and the content is visible on the physical TV.
4. Use **Refresh TV** once and confirm the displayed Google Slides reload.
5. Open the CloudWatch dashboard and confirm requests are arriving without new errors or throttles.

Find the deployed dashboard name at any time:

```bash
aws cloudformation describe-stacks \
  --stack-name YOUR_STACK_NAME \
  --region ap-southeast-2 \
  --query 'Stacks[0].Outputs[?OutputKey==`OperationsDashboardName`].OutputValue' \
  --output text
```

In the AWS console, choose **CloudWatch → Dashboards**, then open the name returned by `OperationsDashboardName` and select the desired time range. The dashboard defaults to 14 days.

## What healthy looks like

- Both displays keep updating their last connection time. A stale time is primarily a Pi, power, Wi-Fi or clubhouse internet issue.
- `Errors` and `Throttles` stay at zero. One isolated error can be investigated by timestamp; repeated errors need a code or dependency review.
- `ConcurrentExecutions` stays comfortably below the reserved limit of ten.
- p95 `Duration` remains well below the five-second Lambda timeout. Compare changes with the prior week rather than treating one cold start as a fault.
- Invocations form a steady baseline from the one-minute device polling, with extra short bursts when people use the control room.

The dashboard uses AWS-provided Lambda metrics. It creates no custom metrics and sends no synthetic requests. Routine successful requests are intentionally not application-logged. Lambda writes structured JSON only for unexpected application errors and platform warnings/errors, retained for 14 days.

## Investigating a fault

Find the deployment’s log group without copying another club’s resource name:

```bash
aws cloudformation describe-stack-resources \
  --stack-name YOUR_STACK_NAME \
  --region ap-southeast-2 \
  --query "StackResources[?ResourceType=='AWS::Logs::LogGroup'].PhysicalResourceId" \
  --output text
```

Replace `YOUR_STACK_NAME` with the deployment being investigated. If more than one
log group is returned, select the API group from those stack resources. Keep real
resource inventories and support references in private club operational records.

For a timestamp shown on the dashboard, open **CloudWatch → Logs Insights**, select the API log group resolved from the target stack, set the matching time range and run:

```text
fields @timestamp, @message, @requestId
| filter level = "ERROR" or level = "WARN"
| sort @timestamp desc
| limit 100
```

Do not use Live Tail for routine monitoring. A bounded Logs Insights query is easier to correlate and avoids an open-ended session.

Authenticated display changes are recorded separately in the retained DynamoDB audit table. To list the latest changes for one device, first read `AuditTableName` from the stack outputs, then run:

```bash
aws dynamodb query \
  --table-name TABLE_NAME_FROM_STACK_OUTPUTS \
  --region ap-southeast-2 \
  --key-condition-expression 'deviceId = :deviceId' \
  --expression-attribute-values '{":deviceId":{"S":"honours-board-tv"}}' \
  --scan-index-forward false \
  --limit 20
```

Use `court-allocation-tv` for the Kitchen TV. The audit record shows the time, action and authenticated actor without storing login codes or credentials.

## One-to-two-week review

Review a full 14-day dashboard range and record:

- whether either display had a stale last connection time or needed a manual restart;
- total Lambda errors and throttles, plus the cause of each non-zero period;
- p95 duration and maximum concurrency compared with the baseline;
- whether schedules changed at the expected Melbourne times;
- operator actions from the audit table and any user confusion reported; and
- AWS month-to-date cost against the USD $1, $5 and $10 budget notifications.

Keep the 14-day logs only while they remain sufficient for the review cadence. The retained audit table is the durable record of user changes; CloudWatch logs are diagnostic data, not an activity history.
