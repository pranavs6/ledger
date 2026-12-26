# Location with an iPhone Shortcut

Ledger logs visits from two Shortcuts automations per place: one when you arrive, one when you leave. Places are just names. The first event with a new name creates the place.

## 1. Create a token

Ledger, Settings, Location Shortcut, **Create token**. Copy it now. It is shown once. **Replace token** makes a new one and the old one stops working.

## 2. Add the arrive automation

1. Shortcuts, **Automation**, **+**, **Arrive**.
2. Choose the location (for example your office) and a radius. Set it to **Run Immediately** and turn off **Notify When Run**.
3. **New Blank Automation**, add the action **Get Contents of URL**.
4. Tap the URL and enter `http://ledger.thinkeagle/api/location`.
5. Expand the action and set:
   - **Method**: POST
   - **Headers**: add `Authorization` with the value `Bearer <your token>`
   - **Request Body**: JSON, with two text fields:
     - `place`: `Office`
     - `event`: `arrive`
6. Done.

## Optional: send the time zone

Ledger shows times in the zone of the device you are looking from, and keeps the zone each visit was recorded in. The Shortcut has no browser, so without help Ledger records nothing for the zone. To add it:

1. Before **Get Contents of URL**, add **Current Date**, then **Format Date**.
2. Set **Date Format** to **Custom** and the format string to `VV`. The result should read like `Europe/London` or `Asia/Kolkata`.
3. In the request body add a third text field `tz` and set it to the **Formatted Date** variable.

Run the Shortcut once by hand and check the result. If it shows an offset such as `GMT+5:30` instead of a name, leave `tz` out: Ledger rejects anything that is not a zone name, and the field is optional.

## 3. Add the leave automation

Same steps with **Leave** as the trigger and `event` set to `leave`. Use exactly the same place name.

Repeat both for each place (Home, Gym and so on).

## Notes

- `ledger.thinkeagle` only resolves over WireGuard. Keep the tunnel on with On Demand, or use `http://ledger.local/api/location` for places on the home network only.
- An arrival closes any visit still open somewhere else, so a missed departure costs nothing more than an early end time.
- The same event sent twice within two minutes is ignored.
- If a departure was missed, end the visit on the Location page with **I have left**.
- Optional: add `at` with an ISO date and time to send an event after the fact.

## Test from a terminal

```sh
curl -X POST http://ledger.thinkeagle/api/location \
  -H "Authorization: Bearer $LEDGER_LOCATION_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"place": "Office", "event": "arrive", "tz": "Europe/London"}'
```

The reply names the place and the visit it opened or closed.
