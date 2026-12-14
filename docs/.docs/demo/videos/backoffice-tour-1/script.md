<!--
SPDX-License-Identifier: GPL-2.0-or-later
Copyright (C) 2026 Oriol Rius

Made from script.json by tools/screenplay.mjs. Change script.json, not this file.
-->

# Linux Lab: Teach a class

Three voices: **NARRATOR** (product guide, 170 words), **DANIEL** (workshop instructor, 338 words), **LENA** (workshop student, 157 words). 665 words in all.

## 0. Find the class (the instructor's screen)

_T1 · 0:00 to 1:25. Before capture, start five student sessions. Give Lena an earlier stored clip, a pending lease and a folded cloud card. In her guest create ~/empty and ~/field-guide/index.html with the heading “Lena’s field guide”. Start guide with docker run -d --name guide -p 8080:80 -v "$HOME/empty:/usr/share/nginx/html:ro" nginx:alpine. On Aina’s server use the heading “Aina’s field guide”. These are independent practice disks. Use the neutral Linux Lab / Console Backoffice mastheads. Keep names and client addresses within the demo class. Rest the pointer on each result. Hold the evidence at readable size. Replace [elapsed] with the real wall time removed. For an unexpected idle wait over three seconds, label the cut with its operation and elapsed time. Times below are edit targets; set final offsets from the timed rehearsal. Voice offsets below are seconds from the action cue. Match each result line to its first readable frame. Adjust the edit to the approved voice in rehearsal. AINA denotes Aina’s screen; she has no spoken part. EDIT is the coverage appendix; stop capture before it. Use a finished clip from Linux shell. Keep Lena’s codewhale tab streaming from the start. Give Daniel a neutral download directory, /tmp/class-clips._

1. **DANIEL** **0:00** · Start on the plate “Demo class: invented people”. Reveal Daniel’s signed-in Live overview. Hold the neutral masthead, release, Signed in as and Updated next to the six navigation links. Rest on the release for two seconds. Voice at +1.4, +8.9 s. Sources: `backoffice/web/src/App.vue`, `backoffice/web/src/Dashboard.vue`.

   _On screen: Daniel Reyes, the release and refresh time are legible with Live overview, Students, AWS, LLM, Tailnet and Kurento._

   **NARRATOR:** Each student in Linux Lab gets a Linux machine in a browser tab.

   **DANIEL:** I’m Daniel. From the backoffice I see who’s here for my Containers class.

2. **DANIEL** **0:15** · Frame the five counter cards together before anyone leaves. Voice at +1.6, +9.1 s. Sources: `backoffice/web/src/Dashboard.vue`.

   _On screen: Students online reads 5. Live terminals, Live desktops, Open tabs and Registered accounts have values._

   **DANIEL:** Five students so far, and more live terminals than students.

   **NARRATOR:** The neighboring cards count their desktops and open tabs across the class.

3. **DANIEL** **0:30** · Follow Lena’s row across Online students, from her name and workshop through her terminal buttons to the last heartbeat, IP and browser. Voice at +2.2, +11.2 s. Sources: `backoffice/web/src/Dashboard.vue`, `backoffice/presence.go`.

   _On screen: Lena and Aina have separate rows in Containers. Visible tabs and time online remain readable._

   **DANIEL:** Here’s Lena in Containers. Each button opens one of her terminals, or her desktop.

   **NARRATOR:** Each open tab sends a heartbeat every thirty seconds.

4. **DANIEL** **0:47** · Scroll to the workshop tiles. Rest on Containers, Linux shell and Networking and their online counts. Voice at +1.2, +7.8 s. Sources: `backoffice/web/src/Dashboard.vue`, `backoffice/main.go`.

   _On screen: The tiles group the five students by the workshop they selected._

   **DANIEL:** We’ve got two people in Containers today. Where are the other three?

   **NARRATOR:** The school sets the workshop names. Each tile counts the students who chose it.

5. **DANIEL** **1:01** · Return to the counters. In Omar’s background window close his last lab tab. Keep Daniel’s table in view through its next five-second refresh, uncut. Scroll to Account activity and open the folded Recently offline block. Voice at +2.1, +10.7, +17.6 s. Sources: `backoffice/main.go`, `backoffice/presence.go`, `backoffice/web/src/Dashboard.vue`.

   _On screen: Students online changes from 5 to 4. Omar leaves the online table and appears under Recently offline._

   **DANIEL:** Omar just closed his last tab. Watch the number of students online.

   **DANIEL:** Four now. There’s Omar under Recently offline.

   **NARRATOR:** A closed tab says goodbye at once. Without a goodbye, the lab waits ninety seconds.

## 1. Find Lena (the instructor's screen)

_T2 · 1:25 to 2:15._

1. **DANIEL** **1:25** · Click Students. Frame Omar’s offline row beside the online students and the columns for workshop, terminals, desktops, last active and recording account. Voice at +3.3 s. Sources: `backoffice/web/src/Students.vue`.

   _On screen: Omar is still in the student directory._

   **DANIEL:** Omar still has a student record here. His earlier work stays available.

2. **DANIEL** **1:36** · Type cont in the search field. Select Online only. Hold the two results. Click Clear filters, then open Lena Hoffmann. Voice at +1.3, +8.7 s. Sources: `backoffice/web/src/Students.vue`.

   _On screen: Only Lena and Aina match Containers. Clear filters briefly restores the full list._

   **DANIEL:** I’ll search for part of our workshop name and keep only people online.

   **DANIEL:** That leaves Lena and Aina. Let’s see how Lena’s getting on.

3. **DANIEL** **1:50** · Frame Lena’s profile facts, including the Coding agent fact. Hold on the earlier finished clip totals and the linked online tailnet machine. Voice at +1.3, +8.7 s. Sources: `backoffice/web/src/Student.vue`.

   _On screen: Status and Containers, session count and recorded time, clip count, size and duration, node name and address all have values._

   **DANIEL:** This is Lena’s page. Here’s the video we have from her earlier session.

   **NARRATOR:** Her machine also has a name on the school’s private network.

4. **DANIEL** **2:04** · Expand Workshop selections to show the dates. Point to the Sessions, AWS sandbox and Coding agent tab labels. Stay on Sessions; show no sandbox content in this shot. Voice at +3 s. Sources: `backoffice/web/src/Student.vue`.

   _On screen: Lena’s latest choice is Containers. All three tabs are visible._

   **DANIEL:** There’s the date she chose Containers. Her assistant and sandbox have tabs here too.

## 2. Help at the failure (both screens)

_T3 · 2:15 to 4:00._

1. **DANIEL** **2:15** · Cut in with Aina’s exercise player open. Choose Watch live by the tooltip naming the exercise tab for each student. Show Aina’s curl -s localhost:8080 result, close her player, then watch Lena run curl -i localhost:8080/. Start Lena’s line on 403. Voice at +2, +10 s. Sources: `backoffice/web/src/Player.vue`, `backoffice/streams.go`, `backoffice/web/src/Dashboard.vue`, `docs/.docs/demo/videos/linux-lab-demo/script.json`.

   _On screen: Aina’s heading reads “Aina’s field guide”. Lena gets HTTP 403 Forbidden. Both players offer Take control._

   **DANIEL:** Aina, first. Her web server sends back the heading she wrote.

   **LENA:** Mine says 403 Forbidden. Daniel, does that mean my server stopped?

2. **DANIEL** **2:31** · Close the terminal player. In Lena’s overview row read the desktop duration and viewer count. Click Watch live for the desktop. In Lena’s exercise terminal run ls ~/field-guide. Note the clip-relative playback time of index.html for T5. Lena’s “There it is” lands on the listing. Voice at +2.5, +7.6, +11.4 s. Sources: `backoffice/web/src/Dashboard.vue`, `backoffice/web/src/DesktopPlayer.vue`, `backoffice/desktop.go`, `web/src/screencast.ts`, `docs/.docs/demo/videos/linux-lab-demo/script.json`.

   _On screen: index.html appears in the exercise terminal and on the next live desktop frame._

   **LENA:** I’ll look for the file in my course folder. There it is.

   **DANIEL:** I see that listing on your lab desktop too.

   **NARRATOR:** One picture each second, just of the lab. Her other browser tabs stay private.

3. **DANIEL** **2:48** · Close the desktop player. Reopen Lena’s exercise terminal from her row. Frame both screens and click Take control in Daniel’s player. Voice at +1.5, +7.6 s. Sources: `backoffice/web/src/Player.vue`, `backoffice/control.go`, `web/src/control.ts`, `docs/.docs/demo/videos/linux-lab-demo/script.json`.

   _On screen: Daniel’s player gains a gold border. Lena sees a notice naming Daniel Reyes._

   **DANIEL:** Lena, I’m taking your exercise terminal for a moment.

   **LENA:** I see your name on the notice. Go ahead, I’m watching.

4. **DANIEL** **3:01** · In the controlled terminal type the inspection command and press Enter. Use the guide container prepared before T1. Voice at +2.3, +11.1 s. Sources: `backoffice/web/src/Player.vue`, `backoffice/control.go`, `docs/.docs/demo/videos/linux-lab-demo/script.json`.

   ```
   docker inspect -f '{{range .Mounts}}{{.Source}} -> {{.Destination}}{{end}}' guide
   ```

   _On screen: The source path ends in /empty. The destination is the nginx web root._

   **DANIEL:** Your server answered. Let’s ask Docker which folder the server actually reads.

   **LENA:** There’s the problem. It reads the empty folder. My page is somewhere else.

5. **DANIEL** **3:19** · In the player message box enter the command as one line. Click Send. Capture the full line on both screens and mark its position in the text replay. Voice at +1.8, +9.7, +17.9 s. Sources: `backoffice/web/src/Player.vue`, `docs/.docs/demo/videos/linux-lab-demo/script.json`.

   ```
   docker rm -f guide && docker run -d --name guide -p 8080:80 -v "$HOME/field-guide:/usr/share/nginx/html:ro" nginx:alpine
   ```

   _On screen: The old demo container stops. Docker returns the replacement container ID. The mount now points to the course folder._

   **DANIEL:** I’ll send the whole command together so you can follow what changes.

   **LENA:** That starts the container again with my course folder where the server looks.

   **NARRATOR:** The fix happens in the student’s own terminal, in front of her.

6. **LENA** **3:43** · Daniel clicks Release control. Hold Lena’s second named notice. At her own prompt Lena enters the command. Voice at +2.3, +10.8 s. Sources: `backoffice/web/src/Player.vue`, `web/src/control.ts`, `docs/.docs/demo/videos/linux-lab-demo/script.json`.

   ```
   curl -s localhost:8080/
   ```

   _On screen: The gold border disappears. Lena’s terminal prints her own heading, “Lena’s field guide”._

   **DANIEL:** Your turn, Lena. Try asking the server for your page again.

   **LENA:** I see you’ve let go. And there’s my heading this time!

## 3. Teach through the assistant (both screens)

_T4 · 4:00 to 5:10._

1. **DANIEL** **4:00** · Open Students → Lena → Coding agent. Frame the alias and creation date, requests, tokens, last seven days, cost, last day and model. Record the baseline totals privately. Voice at +1.4, +9 s. Sources: `backoffice/web/src/LlmStudent.vue`.

   _On screen: A populated row belongs to Lena. Keep other requests from her key idle during this comparison._

   **DANIEL:** Lena has an assistant in her lab. Here’s what she’s used so far.

   **NARRATOR:** Keep that request count in mind for the next check.

2. **DANIEL** **4:14** · Click Talk to Codewhale in the profile fact. In the live codewhale player send the question below through its message box. Keep Lena’s assistant and visible tool terminal in the split view. Voice at +2.8, +12.3 s. Sources: `backoffice/web/src/Student.vue`, `backoffice/web/src/Player.vue`.

   ```
   How can Lena tell which folder her guide container serves?
   ```

   _On screen: The addressed tab is codewhale. Daniel’s actual question appears in Lena’s assistant._

   **DANIEL:** Lena, I’ll ask your assistant how to check that folder next time.

   **LENA:** Your question just appeared in my assistant tab.

3. **DANIEL** **4:32** · Hold for the real model response. Show its explanation, its single command entering a visible shell, the output and its interpretation. Keep its actual words. Release control. Label any cut “Waiting for the assistant · [elapsed]”. If the natural question repeatedly fails to produce a visible check, report the rehearsal result and revise the scene. Keep the question natural. Voice at +1.6, +9.6, +15.7 s. Sources: `backoffice/web/src/Student.vue`, `backoffice/web/src/Player.vue`. _(The recording shortens this wait.)_

   _On screen: The recorded tool action and output are legible. Retake if the model skips the terminal or chains commands._

   **LENA:** It explains what it’s looking for. Now watch the command in my terminal.

   **DANIEL:** What did you find out from the answer?

   **LENA:** Now I know which folder the server reads, and how to check it myself.

4. **DANIEL** **4:54** · Return to Lena’s Coding agent tab. Cut the usage refresh wait with “Usage refresh · [elapsed]”. Match the baseline framing. Voice at +1.8, +9.5 s. Sources: `backoffice/web/src/LlmStudent.vue`. _(The recording shortens this wait.)_

   _On screen: Requests and tokens both exceed the recorded baseline. Read actual values from the page._

   **DANIEL:** Let’s look at her usage now that the assistant has answered.

   **NARRATOR:** Both totals went up. One question can take several requests to the model.

## 4. Find the evidence (the instructor's screen)

_T5 · 5:10 to 6:51._

1. **DANIEL** **5:10** · Lena opens her account menu, clicks Log out and confirms. Daniel reopens her Sessions tab. If needed cut with “Recording ready · [elapsed]”. Voice at +1.5, +8.5 s. Sources: `backoffice/streams.go`, `backoffice/asciinema.go`. _(The recording shortens this wait.)_

   _On screen: Her live stream ends and the saved terminal session gains Play recording._

   **LENA:** Class is over. I’ll sign out and let the recording finish.

   **NARRATOR:** Each student has a recording account linked to their school email.

2. **DANIEL** **5:24** · Read the Containers group count and recorded time. Fold and reopen the group. Select With recording. Voice at +1.5, +8.3 s. Sources: `backoffice/web/src/Student.vue`.

   _On screen: The rows disappear and return. The filter highlights With recording._

   **DANIEL:** There’s her earlier Linux shell workshop. I want today’s Containers session.

   **DANIEL:** I’ll keep just the sessions that have a recording.

3. **DANIEL** **5:37** · Find Lena’s exercise terminal by name, browser, start and duration. Click Play recording. Seek first to the T3 curl error, then to the sent mount command and Lena’s successful curl. Pause. Voice at +2.6, +11.7 s. Sources: `backoffice/web/src/Student.vue`, `backoffice/web/src/Player.vue`.

   _On screen: The replay shows 403, then the corrected folder and Lena’s heading._

   **DANIEL:** Watch what happened when Lena asked the server for her page.

   **NARRATOR:** Daniel skips from the refusal to the new mount and Lena’s successful check.

4. **DANIEL** **5:56** · Close replay. Select Desktops in place of With recording. Hover the finished clip button. Cut any pending upload with “Clip upload · [elapsed]”. Voice at +1.3, +8.1 s. Sources: `backoffice/web/src/Student.vue`, `backoffice/clips.go`. _(The recording shortens this wait.)_

   _On screen: The row shows its start and duration. The tooltip reads “In object storage”._

   **DANIEL:** The text replay has our commands. I want the picture Lena saw.

   **DANIEL:** This desktop clip has finished uploading. The button tells me where it’s stored.

5. **DANIEL** **6:10** · Click the clip and seek just before the clip-relative time logged in T3. Play through ls ~/field-guide, then pause on index.html. Voice at +1.4, +6.7 s. Sources: `backoffice/web/src/DesktopPlayer.vue`.

   _On screen: The listing appears in the in-page clip._

   **DANIEL:** Remember when Lena looked for her file?

   **LENA:** There’s my listing again. You caught it on the desktop recording.

6. **DANIEL** **6:22** · Click Download and open the saved video from the browser download list. Use file:///tmp/class-clips/ with a neutral filename. Seek just before the same change and play across it. Voice at +1, +7 s. Sources: `backoffice/web/src/DesktopPlayer.vue`.

   _On screen: The file:// tab plays the saved clip and shows the listing appear._

   **DANIEL:** I’ll open the downloaded video and play it on my computer.

   **LENA:** There’s my file again, right where we paused the first clip.

7. **DANIEL** **6:34** · Return to the backoffice clip. Copy its full address including the video parameter. Open a new signed-in tab, paste, navigate and play. Voice at +2.3, +10.8 s. Sources: `backoffice/web/src/route.ts`.

   _On screen: The clip number and changed picture match in both tabs._

   **DANIEL:** I’ll keep the address of this clip for our next class.

   **NARRATOR:** A signed-in instructor who opens that link gets the same recording.

## 5. Close (the instructor's screen)

_T6 · 6:51 to 7:12._

1. **DANIEL** **6:51** · Close the player. Hold Lena’s Sessions page at rest through the end. Voice at +1, +9.4, +15.7 s. Sources: `web/src/welcome.ts`, `docs/0.teaching/1.first-lab.md`.

   _On screen: Containers and its recordings stay in frame._

   **LENA:** I saw the recording notice before I started. It’s on my top bar and in my account menu.

   **DANIEL:** And I have the record: the class, Lena’s problem, and how we fixed it.

   **NARRATOR:** Part two follows Daniel as he runs the service for the school.

2. **EDIT** End capture at 7:12.

## Row id → scene → line or action

11.1 seconds per primary live row on average. Times mark the action start. Add the voice offsets shown above for the spoken cues.

| Row id | Scene | Time | Line or action |
| --- | --- | --- | --- |
| B02 | T1 | 0:00 | Action 1 and voice · `s00-find-the-class.0`, `s00-find-the-class.1` |
| B03 | T1 | 0:00 | Action 1 and voice · `s00-find-the-class.0`, `s00-find-the-class.1` |
| B05 | T5 | 6:34 | Action 7 and voice · `s04-find-the-evidence.12`, `s04-find-the-evidence.13` |
| B06 | T1 | 0:00 | Action 1 and voice · `s00-find-the-class.0`, `s00-find-the-class.1` |
| B07 | T1 | 0:15 | Action 2 and voice · `s00-find-the-class.2`, `s00-find-the-class.3` |
| B08 | T1 | 0:15 | Action 2 and voice · `s00-find-the-class.2`, `s00-find-the-class.3` |
| B09 | T1 | 0:30 | Action 3 and voice · `s00-find-the-class.4`, `s00-find-the-class.5` |
| B10 | T3 | 2:31 | Action 2 and voice · `s02-help-at-the-failure.2`, `s02-help-at-the-failure.3`, `s02-help-at-the-failure.4` |
| B11 | T1 | 0:30 | Action 3 and voice · `s00-find-the-class.4`, `s00-find-the-class.5` |
| B12 | T1 | 0:47 | Action 4 and voice · `s00-find-the-class.6`, `s00-find-the-class.7` |
| B15 | T1 | 1:01 | Action 5 and voice · `s00-find-the-class.8`, `s00-find-the-class.9`, `s00-find-the-class.10` |
| B17 | T2 | 1:25 | Action 1 and voice · `s01-find-lena.0` |
| B18 | T2 | 1:36 | Action 2 and voice · `s01-find-lena.1`, `s01-find-lena.2` |
| B19 | T2 | 1:50 | Action 3 and voice · `s01-find-lena.3`, `s01-find-lena.4` |
| B20 | T4 | 4:14 | Action 2 and voice · `s03-teach-through-the-assistant.2`, `s03-teach-through-the-assistant.3` |
| B21 | T2 | 1:50 | Action 3 and voice · `s01-find-lena.3`, `s01-find-lena.4` |
| B22 | T2 | 1:50 | Action 3 and voice · `s01-find-lena.3`, `s01-find-lena.4` |
| B24 | T2 | 2:04 | Action 4 and voice · `s01-find-lena.5` |
| B25 | T2 | 2:04 | Action 4 and voice · `s01-find-lena.5` |
| B26 | T5<br>T5 | 5:24<br>5:56 | Action 2 and voice · `s04-find-the-evidence.2`, `s04-find-the-evidence.3`<br>Action 4 and voice · `s04-find-the-evidence.6`, `s04-find-the-evidence.7` |
| B27 | T5 | 5:24 | Action 2 and voice · `s04-find-the-evidence.2`, `s04-find-the-evidence.3` |
| B28 | T5 | 5:24 | Action 2 and voice · `s04-find-the-evidence.2`, `s04-find-the-evidence.3` |
| B30 | T5 | 5:37 | Action 3 and voice · `s04-find-the-evidence.4`, `s04-find-the-evidence.5` |
| B32 | T5 | 5:56 | Action 4 and voice · `s04-find-the-evidence.6`, `s04-find-the-evidence.7` |
| B34 | T4<br>T4 | 4:00<br>4:54 | Action 1 and voice · `s03-teach-through-the-assistant.0`, `s03-teach-through-the-assistant.1`<br>Action 4 and voice · `s03-teach-through-the-assistant.7`, `s03-teach-through-the-assistant.8` |
| B36 | T3 | 2:15 | Action 1 and voice · `s02-help-at-the-failure.0`, `s02-help-at-the-failure.1` |
| B37 | T3 | 2:15 | Action 1 and voice · `s02-help-at-the-failure.0`, `s02-help-at-the-failure.1` |
| B38 | T3<br>T3 | 2:48<br>3:01 | Action 3 and voice · `s02-help-at-the-failure.5`, `s02-help-at-the-failure.6`<br>Action 4 and voice · `s02-help-at-the-failure.7`, `s02-help-at-the-failure.8` |
| B40 | T3 | 3:43 | Action 6 and voice · `s02-help-at-the-failure.12`, `s02-help-at-the-failure.13` |
| B41 | T3<br>T3 | 2:48<br>3:43 | Action 3 and voice · `s02-help-at-the-failure.5`, `s02-help-at-the-failure.6`<br>Action 6 and voice · `s02-help-at-the-failure.12`, `s02-help-at-the-failure.13` |
| B42 | T3 | 3:19 | Action 5 and voice · `s02-help-at-the-failure.9`, `s02-help-at-the-failure.10`, `s02-help-at-the-failure.11` |
| B44 | T4<br>T4 | 4:14<br>4:32 | Action 2 and voice · `s03-teach-through-the-assistant.2`, `s03-teach-through-the-assistant.3`<br>Action 3 and voice · `s03-teach-through-the-assistant.4`, `s03-teach-through-the-assistant.5`, `s03-teach-through-the-assistant.6` |
| B45 | T5 | 5:37 | Action 3 and voice · `s04-find-the-evidence.4`, `s04-find-the-evidence.5` |
| B46 | T5 | 5:10 | Action 1 and voice · `s04-find-the-evidence.0`, `s04-find-the-evidence.1` |
| B47 | T5 | 5:10 | Voice · `s04-find-the-evidence.1` |
| B48 | T3 | 2:31 | Action 2 and voice · `s02-help-at-the-failure.2`, `s02-help-at-the-failure.3`, `s02-help-at-the-failure.4` |
| B49 | T5 | 6:10 | Action 5 and voice · `s04-find-the-evidence.8`, `s04-find-the-evidence.9` |
| B50 | T5 | 6:22 | Action 6 and voice · `s04-find-the-evidence.10`, `s04-find-the-evidence.11` |
| B51 | T5<br>T5 | 5:56<br>6:22 | Action 4 and voice · `s04-find-the-evidence.6`, `s04-find-the-evidence.7`<br>Action 6 and voice · `s04-find-the-evidence.10`, `s04-find-the-evidence.11` |
| B52 | T6 | 6:51 | Voice · `s05-close.0` |
| B91 | T1 | 1:01 | Action 5 and voice · `s00-find-the-class.8`, `s00-find-the-class.9`, `s00-find-the-class.10` |
| B94 | T1 | 0:47 | Voice · `s00-find-the-class.7` |
