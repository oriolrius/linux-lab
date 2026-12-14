<!--
SPDX-License-Identifier: GPL-2.0-or-later
Copyright (C) 2026 Oriol Rius

Made from script.json by tools/screenplay.mjs. Change script.json, not this file.
-->

# Linux Lab: Run the service

Three voices: **NARRATOR** (product guide, 266 words), **DANIEL** (workshop instructor, 428 words), **LENA** (workshop student, 34 words). 728 words in all.

## 0. Who gets in, and what stays (the instructor's screen)

_O1 · 0:00 to 0:35. Prepare real assistant usage on two UTC days, an older key for Omar, stable finished video for Lena, and an active desktop for Aina. Keep the cloud cards folded until O5. Only simulated cloud amounts carry the simulation label. Capture Aina on her third display. Before O4 obtain a bucket listing after Lena’s previous upload. Keep her current session open through O5 with no clip ending or rotating during O4. In O3 start her course server on 8080. Use the neutral Linux Lab / Console Backoffice mastheads. Keep names and client addresses within the demo class. Rest the pointer on each result. Hold the evidence at readable size. Replace [elapsed] with the real wall time removed. For an unexpected idle wait over three seconds, label the cut with its operation and elapsed time. Times below are edit targets; set final offsets from the timed rehearsal. Voice offsets below are seconds from the action cue. Match each result line to its first readable frame. Adjust the edit to the approved voice in rehearsal. AINA denotes Aina’s screen; she has no spoken part. EDIT is the coverage appendix; stop capture before it. Use a demo device name for Daniel on every device list. Replace TEST_IP with the permitted test server address and NODE_IP with Lena’s address from this take wherever used. Use a clean take database. Off camera run aws/step.sh reset backoffice, then prepare. Verify blocked returns zero DNS queries and connections before and after the take. Never press Credentials or Open console in a take. Before recording, use Omar’s older key from his background session to request a model outside its allowed list. Check that his real failures appear in the selected UTC period. Stop retries before the baseline. Use a permitted model for both later questions. Preflight the gateway frame, role names and demo bucket name for identifying text._

1. **DANIEL** **0:00** · Show “Demo class: invented people” over sign-in. Reveal Daniel’s six backoffice links and neutral masthead. Voice at +0.1, +4.9, +11.5 s. Sources: `backoffice/main.go`, `deploy/README.md`, `docs/0.product/10.deployment.md`, `docs/0.product/9.security.md`.

   _On screen: All four optional modules appear beside Live overview and Students._

   **DANIEL:** I’m Daniel. I teach here and run Linux Lab on our school’s servers.

   **NARRATOR:** The school chooses each module and keeps the recordings. Only listed instructors get in with a school sign-in.

   **DANIEL:** We set which email domains get access and which proxies and browser origins we trust.

2. **DANIEL** **0:17** · Live overview → Account activity. Open the folded Keycloak sessions block. Frame an invented directory session, last access and address. Voice at +0.3, +4.4 s. Sources: `backoffice/web/src/Dashboard.vue`, `backoffice/keycloak.go`, `backoffice/control.go`.

   _On screen: A dated identity-provider session is legible._

   **DANIEL:** Here’s the sign-in record: who, when, and from where.

   **NARRATOR:** The server log also records each take and release of instructor control.

3. **DANIEL** **0:26** · Open the folded Registered accounts block. Search for Omar Haddad using his surname. Voice at +2.7 s. Sources: `backoffice/web/src/Dashboard.vue`.

   _On screen: One enabled directory entry for Omar remains._

   **DANIEL:** Omar’s assistant keeps failing. Is his school account enabled? Yes.

## 1. The assistant: use, cost, keys (both screens)

_O2 · 0:35 to 2:05._

1. **DANIEL** **0:35** · Click LLM. Open Period and choose Last 7 days. Frame the UTC range and all cards. Use the actual cost, above zero. Rest the pointer on the period’s real charge. W1 must hide the default gateway hostname even during navigation. Voice at +1.6, +9.1 s. Sources: `backoffice/web/src/Llm.vue`, `backoffice/codewhale.go`.

   _On screen: Requests, tokens in and out, cost, students and failures appear together._

   **DANIEL:** Let’s look at the last seven days. The dates here use UTC.

   **NARRATOR:** The gateway prices each request from its own price list.

2. **DANIEL** **0:50** · Show two populated UTC days under By day. Scroll to By student. Compare Lena’s class usage with Omar’s failed requests and note his initial request and token totals and active key state. Voice at +1.3, +8.7 s. Sources: `backoffice/web/src/Llm.vue`, `backoffice/codewhale.go`.

   _On screen: Two daily bars and distinct per-student usage are legible._

   **DANIEL:** Two days of class work. Lena’s requests went through. What happened to Omar’s?

   **NARRATOR:** Omar kept requesting a model outside his allowed list. Daniel opens the student record.

3. **DANIEL** **1:05** · Open Omar → Coding agent. Frame alias and Made date. Click Revoke key with a native dialog handler already attached. Hold the confirmation naming Omar for two seconds, accept, then hold Revoked here. Voice at +1.4, +8.9 s. Sources: `backoffice/codewhale.go`, `web/src/codewhale.ts`, `backoffice/web/src/LlmStudent.vue`.

   _On screen: The secret stays hidden. Omar’s key state changes and his earlier usage is still visible._

   **DANIEL:** That’s Omar’s alias and issue date. Even I never see the key itself.

   **DANIEL:** I’ll revoke this one to stop the retries while we check his session.

4. **DANIEL** **1:20** · On Omar’s page click Talk to Codewhale: his live codewhale terminal opens in Daniel’s player. Do not take control. Omar’s background window keeps its current boot and sends “What does pwd show?” in codewhale. Hold the genuine refusal in the player, with no gateway address or key in frame. Daniel’s “The service refuses it” lands on the refusal. Voice at +3, +8.6 s. Sources: `backoffice/web/src/LlmStudent.vue`, `backoffice/codewhale.go`, `deploy/README.md`.

   _On screen: The same session fails its next model request._

   **DANIEL:** Look at his next request in my player. The service refuses it.

   **NARRATOR:** The school chooses the models and tools its students may use.

5. **DANIEL** **1:34** · Omar’s background window cold-boots. Cut with “New boot · [elapsed]”. Click Talk to Codewhale again for his new session. Omar’s window sends “What does pwd show?” again; retain the actual reply in the player. Return to Coding agent and show the alias with its fresh Made time. Prepare the previous key early enough to distinguish the times. Hold each of the real reply and the new Made time. Cut any model wait with “Assistant response · [elapsed]”. Voice at +2.9, +12.5 s. Sources: `backoffice/codewhale.go`. _(The recording shortens this wait.)_

   _On screen: A working request, a replacement key with the same email-based alias and a later creation time._

   **DANIEL:** Let’s try the same question after Omar starts his machine again.

   **DANIEL:** He has an answer now. Same alias, new issue date.

6. **DANIEL** **1:53** · Return to the same LLM period and Omar row. Label the wait “Usage refresh · [elapsed]”. Compare against Omar’s own baseline. Voice at +0.8, +6.1 s. Sources: `backoffice/web/src/Llm.vue`, `backoffice/codewhale.go`. _(The recording shortens this wait.)_

   _On screen: Active, with requests and tokens above the earlier totals._

   **DANIEL:** Back on the class page, Omar’s key shows Active again.

   **NARRATOR:** His new requests add to his old totals. His usage history stays with him.

## 2. The private network (both screens)

_O3 · 2:05 to 3:50._

1. **DANIEL** **2:05** · Click Tailnet. Hold the five totals, including online machines, students with a machine, identities kept, other machines and join keys. Voice at +2, +10.1 s. Sources: `backoffice/tailnet.go`, `web/src/tailscale.ts`, `backoffice/web/src/Tailnet.vue`.

   _On screen: There is one student node for each participating student._

   **DANIEL:** Here’s our private network. How many student machines have joined today?

   **NARRATOR:** The school keeps each machine’s identity across browsers.

2. **DANIEL** **2:20** · Scroll to Network. Hold the demo login server, name domain, tag, one-use key lifetime, hourly limit and Access rule. Voice at +1.8, +9.5 s. Sources: `backoffice/web/src/Tailnet.vue`, `deploy/README.md`.

   _On screen: The written rule grants instructors access and separates student machines._

   **DANIEL:** A join key works once. Here’s who gets through after that.

   **NARRATOR:** Instructors reach students. Students stay apart. The exit refuses traffic to private addresses.

3. **DANIEL** **2:36** · Under Student machines type Lena, select Online only and expand Details of her machine. Read name and address for the browser test. Keep owner, tags, joined, last seen, expiry and key count in view. Voice at +1.7, +9 s. Sources: `backoffice/web/src/Tailnet.vue`.

   _On screen: One matching online node expands. Its actual DNS name is legible._

   **DANIEL:** I’ll find Lena’s machine. Its record tells me who owns it.

   **DANIEL:** This name and address are the ones I need for her site.

4. **DANIEL** **2:51** · Scroll to Other machines. Frame Daniel’s client and the exit node with its default routes. Voice at +1.5, +8.8 s. Sources: `backoffice/web/src/Tailnet.vue`, `deploy/wisp/server.mjs`.

   _On screen: The exit routes identify which machine carries outbound traffic._

   **DANIEL:** Under Other machines I see my own computer and our exit node.

   **NARRATOR:** Without this network, a proxy carries the lab page’s web traffic. It refuses private addresses and mail.

5. **DANIEL** **3:07** · On Daniel’s joined instructor computer open a browser tab. Type http:// followed by the exact node name from Lena’s row and :8080/. Press Enter. Voice at +2.3, +10.4 s. Sources: `docs/0.teaching/3.instructors.md`, `backoffice/tailnet.go`.

   _On screen: The address contains the same node name. The page reads “Lena’s field guide”._

   **DANIEL:** Let’s open that name on port 8080 from my computer.

   **LENA:** That’s my field guide, Daniel. You’re reading it from my browser tab.

6. **AINA** **3:24** · Cut directly to Aina’s labelled headed window, cropped to her Network panel and terminal as in R1 of console-tour-2. Keep her cloud card outside the shot and its transitions: a simulation label over this network proof would mislead. Open Network → devices. Show no other student. At her shell run curl with the numeric address from Lena’s row in place of NODE_IP, to test reachability independent of DNS. Keep the actual timeout beside the device list. Voice at +1.8, +8.9, +16.4, +21.4 s. Sources: `backoffice/web/src/Tailnet.vue`.

   ```
   curl --noproxy '*' --connect-timeout 3 http://NODE_IP:8080/
   ```

   _On screen: Aina sees the instructor and exit node. Lena is absent and the same service that answered Daniel gives Aina no response._

   **NARRATOR:** Here’s Aina’s device list: Daniel and the exit. No Lena.

   **NARRATOR:** Aina tries Lena’s address directly. Watch what happens to the request.

   **DANIEL:** My computer reached Lena.

   **NARRATOR:** Aina’s request times out even with the address.

## 3. The recordings: from the stream to the storage (the instructor's screen)

_O4 · 3:50 to 5:13._

1. **DANIEL** **3:50** · Click Kurento in Daniel’s first tab. Hold the healthy status and version, CPU, memory, sample age, live and watched desktops, pipelines and incoming video. Voice at +1.6, +9.5 s. Sources: `backoffice/web/src/Kurento.vue`, `backoffice/kurento_admin.go`.

   _On screen: A fresh health sample and nonzero incoming video appear._

   **DANIEL:** Is the school receiving desktop video? Here’s the health of our media server.

   **NARRATOR:** Incoming video shows up even before an instructor opens the player.

2. **DANIEL** **4:05** · Aina’s desktop in the player has her folded cloud card with an amount. Before its first frame show the full label “Local simulation: no real account, invented amounts” beside that card, and keep it while the card is in frame. Frame Aina’s stream while she types ls ~/field-guide to find her page. Read bitrate, packet loss, jitter and recorder state at zero viewers. Duplicate the tab, click Watch live there and leave it connected. Switch back to the first tab for its next refresh. Voice at +2.5, +11.5 s. Sources: `backoffice/web/src/Kurento.vue`.

   _On screen: Aina’s changed picture appears in the second tab. The first tab now counts one viewer on her row._

   **DANIEL:** Aina’s recorder is running. I’ll open her desktop in another tab.

   **DANIEL:** Watch the viewer count on her stream. It just went from zero to one.

3. **DANIEL** **4:24** · Scroll to Recordings storage. Read overall clips, video duration and bytes. Frame the student shares and Lena’s stable totals. In a second student-profile tab frame her desktop recordings fact. Point to the count and size for three seconds in each tab. Voice at +2.3, +11.3 s. Sources: `backoffice/web/src/Kurento.vue`, `backoffice/main.go`, `docs/0.product/9.security.md`.

   _On screen: Clip count, duration and size agree for Lena in both views. Keep her stored totals stable through the comparison._

   **DANIEL:** Here’s Lena’s share of the finished clips. Remember the count and size.

   **NARRATOR:** Her profile shows the same figures. The school chooses who keeps and reads this evidence.

4. **DANIEL** **4:43** · Return to storage. Read bucket listing age and compare its timestamp with Lena’s earlier upload. Show Recordings disk, queued files and free space. Voice at +2.5, +12.2 s. Sources: `backoffice/web/src/Kurento.vue`, `backoffice/main.go`, `backoffice/clips.go`, `backoffice/web/src/Student.vue`.

   _On screen: The listing dates from after upload. The bucket and stored totals agree. Disk values have units._

   **DANIEL:** That bucket check came after Lena’s upload. The local queue is below it.

   **NARRATOR:** A failed upload stays on disk for ten retries, five minutes apart.

5. **DANIEL** **5:02** · In a separate tab open the rig’s local metrics listener at /metrics on its configured metrics port. Frame the real aggregate desktop metrics. Voice at +1, +5.7 s. Sources: `backoffice/kurento_admin.go`, `backoffice/main.go`.

   _On screen: The text has numeric totals and no student names or emails._

   **DANIEL:** Our monitoring service reads these same totals here.

   **NARRATOR:** It gets figures for the service without a list of student names.

## 4. The cloud sandbox (both screens)

_O5 · 5:13 to 7:08. Frame one named block at a time at reading size. Retain the Local simulation label across tab changes and all views within players._

1. **DANIEL** **5:13** · Display “Local simulation: no real account, invented amounts” BEFORE navigating to AWS. Keep it across all views until O6. Show session details and Read again now. Click it and hold the refreshed cards. Voice at +1.7, +10.6 s. Sources: `backoffice/web/src/Aws.vue`, `backoffice/isb_login.go`.

   _On screen: Mock role, regions, last sign-in, read count, leases, spend, resources and high-budget count are legible._

   **NARRATOR:** The cloud sandbox is a local simulation. There’s no real account. The amounts are invented.

   **DANIEL:** Normally the backoffice signs in with a one-time code. I’ll refresh the leases.

2. **DANIEL** **5:30** · Show Lease requests to review beside Lena’s expanded Waiting for approval card. Read her template, amount, duration, date and comment. With Deny visible, attach the native dialog handler, click Approve, hold the confirmation for two seconds and accept. Voice at +2.1, +10.2 s. Sources: `backoffice/web/src/PendingLeases.vue`, `backoffice/aws_routes.go`, `backoffice/web/src/Student.vue`.

   _On screen: Lena’s request disappears and Daniel sees the approval result._

   **LENA:** My request is waiting. Does that budget cover our exercise, Daniel?

   **DANIEL:** It does. I could deny it, or review it on your page. I’ll approve it here.

3. **LENA** **5:47** · Keep the same two windows and Lena’s card expanded. Cut only the wait for its own poll. Label “Sandbox card refresh · [elapsed]”. Do not refresh the browser. Voice at +1.3, +7.8 s. Sources: `backoffice/web/src/PendingLeases.vue`, `backoffice/aws_routes.go`. _(The recording shortens this wait.)_

   _On screen: Waiting for approval becomes Active on Lena’s own card._

   **DANIEL:** Keep your card open, Lena. What happens when it checks again?

   **LENA:** It says Active now, and there’s the time my lease ends.

4. **DANIEL** **6:00** · Frame Active leases: rest on Marc’s budget bar, then his month, yesterday, services and expiry. Point to the “Leases at 70% of budget or more” card and its count, zero in this fixture (Marc is at about 16 % of his budget). Then frame the count line below the table for the one lease outside Daniel’s roles. Voice at +1.2, +7.8 s. Sources: `backoffice/web/src/Aws.vue`.

   _On screen: Aina contributes one to the count but has no account link here._

   **DANIEL:** Marc is well inside his budget. The seventy percent warning card reads zero.

   **DANIEL:** This line counts a lease I can’t open. My role doesn’t cover that account.

5. **AINA** **6:14** · Switch to Aina’s labelled desktop and expand her card under the same simulation label. Voice at +0.9, +6.7 s. Sources: `backoffice/web/src/Aws.vue`.

   _On screen: Aina sees spend against budget and the notice that service spend and resources are unavailable._

   **NARRATOR:** That lease belongs to Aina. Here’s the view from her seat.

   **NARRATOR:** She gets her total against the budget. The service has no scan for her account.

6. **DANIEL** **6:27** · Back on Daniel’s AWS page click Marc’s account link. Frame student, term, budget, role and closed access controls. Leave credentials and console link closed. Voice at +3.3 s. Sources: `backoffice/web/src/AwsAccount.vue`.

   _On screen: Marc’s role and lease dates appear on the scanned account._

   **DANIEL:** My role covers Marc’s account. I can request temporary credentials or a one-time console link.

7. **DANIEL** **6:39** · Scroll to Spend. Show the scan time, daily chart, service and region tables. Scroll to active resources and point to a resource that bills now. Voice at +1.9, +10.4 s. Sources: `backoffice/web/src/AwsAccount.vue`, `backoffice/awsscan.go`.

   _On screen: The day, service, region and resource are readable beside the invented amounts._

   **DANIEL:** Two figures, each with its date: the portal’s lease total and the scan’s cost detail.

   **DANIEL:** Follow the charge down to the service and region. That instance still bills.

8. **DANIEL** **6:56** · Scroll to Recent activity, then open the folded Your actions on this account block. Hold one write event and Daniel’s earlier credentials request with actor, role and time. Voice at +0.8, +6.8 s. Sources: `backoffice/web/src/AwsAccount.vue`.

   _On screen: Both entries belong to Marc’s account. The action is the access request prepared before capture._

   **DANIEL:** Here’s a write in Marc’s account, and my earlier request for credentials.

   **NARRATOR:** Instructors leave a record too. Each entry names the person and role.

## 5. Close (the instructor's screen)

_O6 · 7:08 to 7:30._

1. **DANIEL** **7:08** · Click the Docs link mapped by W1 straight to the local unbranded architecture page, then point to the student and instructor guides in its navigation. Remove the simulation label once the AWS view has gone. Voice at +1.4, +8.8, +16.3 s. Sources: `backoffice/web/src/App.vue`, `docs/`, `deploy/docs.Dockerfile`, `backoffice/session.go`, `web/src/seat.ts`, `deploy/CHANGELOG.md`, `web/vite.config.ts`, `docs/0.product/10.deployment.md`.

   _On screen: The local docs site opens. Both guides are visible._

   **DANIEL:** Our guides open here, with our school’s own name and look.

   **NARRATOR:** Each page load checks for a new release. A student’s second window saves and stops the first.

   **DANIEL:** I choose which services to run. The records stay with our school.

2. **EDIT** End capture at 7:30.

## Row id → scene → line or action

12.9 seconds per primary live row on average. Times mark the action start. Add the voice offsets shown above for the spoken cues.

| Row id | Scene | Time | Line or action |
| --- | --- | --- | --- |
| B01 | O1 | 0:00 | Voice · `s00-who-gets-in-and-what-stays.1` |
| B04 | O6 | 7:08 | Action 1 and voice · `s05-close.0`, `s05-close.1`, `s05-close.2` |
| B101 | O6 | 7:08 | Voice · `s05-close.0` |
| B102 | O4 | 4:24 | Voice · `s03-the-recordings-from-the-stream-to-the-storage.5` |
| B103 | O4 | 4:43 | Voice · `s03-the-recordings-from-the-stream-to-the-storage.7` |
| B104 | O4 | 5:02 | Action 5 and voice · `s03-the-recordings-from-the-stream-to-the-storage.9` |
| B14 | O1 | 0:17 | Action 2 and voice · `s00-who-gets-in-and-what-stays.3`, `s00-who-gets-in-and-what-stays.4` |
| B16 | O1 | 0:26 | Action 3 and voice · `s00-who-gets-in-and-what-stays.5` |
| B33 | O5 | 5:30 | Voice · `s04-the-cloud-sandbox.3` |
| B35 | O2<br>O2 | 1:05<br>1:20 | Action 3 and voice · `s01-the-assistant-use-cost-keys.4`, `s01-the-assistant-use-cost-keys.5`<br>Action 4 and voice · `s01-the-assistant-use-cost-keys.6`, `s01-the-assistant-use-cost-keys.7` |
| B43 | O1 | 0:17 | Voice · `s00-who-gets-in-and-what-stays.4` |
| B53 | O2 | 1:05 | Action 3 and voice · `s01-the-assistant-use-cost-keys.4`, `s01-the-assistant-use-cost-keys.5` |
| B54 | O2 | 0:35 | Action 1 and voice · `s01-the-assistant-use-cost-keys.0`, `s01-the-assistant-use-cost-keys.1` |
| B55 | O2 | 0:35 | Action 1 and voice · `s01-the-assistant-use-cost-keys.0`, `s01-the-assistant-use-cost-keys.1` |
| B56 | O2 | 0:50 | Action 2 and voice · `s01-the-assistant-use-cost-keys.2`, `s01-the-assistant-use-cost-keys.3` |
| B57 | O2<br>O2 | 0:50<br>1:53 | Action 2 and voice · `s01-the-assistant-use-cost-keys.2`, `s01-the-assistant-use-cost-keys.3`<br>Action 6 and voice · `s01-the-assistant-use-cost-keys.10`, `s01-the-assistant-use-cost-keys.11` |
| B58 | O2<br>O2 | 1:34<br>1:53 | Action 5 and voice · `s01-the-assistant-use-cost-keys.8`, `s01-the-assistant-use-cost-keys.9`<br>Action 6 and voice · `s01-the-assistant-use-cost-keys.10`, `s01-the-assistant-use-cost-keys.11` |
| B59 | O2 | 1:20 | Voice · `s01-the-assistant-use-cost-keys.7` |
| B60 | O3 | 2:05 | Action 1 and voice · `s02-the-private-network.0`, `s02-the-private-network.1` |
| B61 | O3 | 2:05 | Action 1 and voice · `s02-the-private-network.0`, `s02-the-private-network.1` |
| B62 | O3 | 2:20 | Action 2 and voice · `s02-the-private-network.2`, `s02-the-private-network.3` |
| B63 | O3 | 2:36 | Action 3 and voice · `s02-the-private-network.4`, `s02-the-private-network.5` |
| B64 | O3 | 2:51 | Action 4 and voice · `s02-the-private-network.6`, `s02-the-private-network.7` |
| B66 | O3 | 3:07 | Action 5 and voice · `s02-the-private-network.8`, `s02-the-private-network.9` |
| B67 | O3<br>O3 | 2:20<br>3:24 | Action 2 and voice · `s02-the-private-network.2`, `s02-the-private-network.3`<br>Action 6 and voice · `s02-the-private-network.10`, `s02-the-private-network.11`, `s02-the-private-network.12`, `s02-the-private-network.13` |
| B68 | O3 | 2:20 | Voice · `s02-the-private-network.3` |
| B69 | O4 | 3:50 | Action 1 and voice · `s03-the-recordings-from-the-stream-to-the-storage.0`, `s03-the-recordings-from-the-stream-to-the-storage.1` |
| B70 | O4 | 3:50 | Action 1 and voice · `s03-the-recordings-from-the-stream-to-the-storage.0`, `s03-the-recordings-from-the-stream-to-the-storage.1` |
| B71 | O4 | 4:05 | Action 2 and voice · `s03-the-recordings-from-the-stream-to-the-storage.2`, `s03-the-recordings-from-the-stream-to-the-storage.3` |
| B73 | O4<br>O4 | 4:24<br>4:43 | Action 3 and voice · `s03-the-recordings-from-the-stream-to-the-storage.4`, `s03-the-recordings-from-the-stream-to-the-storage.5`<br>Action 4 and voice · `s03-the-recordings-from-the-stream-to-the-storage.6`, `s03-the-recordings-from-the-stream-to-the-storage.7` |
| B74 | O4 | 4:43 | Action 4 and voice · `s03-the-recordings-from-the-stream-to-the-storage.6`, `s03-the-recordings-from-the-stream-to-the-storage.7` |
| B77 | O4 | 5:02 | Action 5 and voice · `s03-the-recordings-from-the-stream-to-the-storage.8`, `s03-the-recordings-from-the-stream-to-the-storage.9` |
| B78 | O5 | 5:13 | Action 1 and voice · `s04-the-cloud-sandbox.0`, `s04-the-cloud-sandbox.1` |
| B79 | O5<br>O5 | 5:13<br>6:00 | Action 1 and voice · `s04-the-cloud-sandbox.0`, `s04-the-cloud-sandbox.1`<br>Action 4 and voice · `s04-the-cloud-sandbox.6` |
| B80 | O5<br>O5 | 5:30<br>5:47 | Action 2 and voice · `s04-the-cloud-sandbox.2`, `s04-the-cloud-sandbox.3`<br>Action 3 and voice · `s04-the-cloud-sandbox.4`, `s04-the-cloud-sandbox.5` |
| B81 | O5 | 6:00 | Action 4 and voice · `s04-the-cloud-sandbox.6`, `s04-the-cloud-sandbox.7` |
| B82 | O5<br>O5 | 6:00<br>6:14 | Action 4 and voice · `s04-the-cloud-sandbox.6`, `s04-the-cloud-sandbox.7`<br>Action 5 and voice · `s04-the-cloud-sandbox.8`, `s04-the-cloud-sandbox.9` |
| B83 | O5 | 6:27 | Action 6 and voice · `s04-the-cloud-sandbox.10` |
| B84 | O5 | 6:27 | Voice · `s04-the-cloud-sandbox.10` |
| B85 | O5 | 6:39 | Action 7 and voice · `s04-the-cloud-sandbox.11`, `s04-the-cloud-sandbox.12` |
| B86 | O5 | 6:39 | Action 7 and voice · `s04-the-cloud-sandbox.11`, `s04-the-cloud-sandbox.12` |
| B87 | O5 | 6:56 | Action 8 and voice · `s04-the-cloud-sandbox.13`, `s04-the-cloud-sandbox.14` |
| B88 | O5 | 6:56 | Action 8 and voice · `s04-the-cloud-sandbox.13`, `s04-the-cloud-sandbox.14` |
| B89 | O5 | 5:13 | Voice · `s04-the-cloud-sandbox.1` |
| B90 | O6 | 7:08 | Voice · `s05-close.1` |
| B92 | O1 | 0:00 | Voice · `s00-who-gets-in-and-what-stays.1` |
| B93 | O6 | 7:08 | Voice · `s05-close.1` |
| B95 | O1 | 0:00 | Voice · `s00-who-gets-in-and-what-stays.2` |
| B96 | O3 | 2:51 | Voice · `s02-the-private-network.7` |
| B98 | O6 | 7:08 | Action 1 and voice · `s05-close.0`, `s05-close.1`, `s05-close.2` |
