<!--
SPDX-License-Identifier: GPL-2.0-or-later
Copyright (C) 2026 Oriol Rius

Made from script.json by tools/screenplay.mjs. Change script.json, not this file.
-->

# Linux Lab: Your first session

Three voices: **NARRATOR** (product guide, 245 words), **DANIEL** (workshop instructor, 12 words), **LENA** (workshop student, 483 words). 740 words in all.

## 0. Join (the student's screen)

_F1 · 0:00 to 1:15. Prepare one CPU, warm image cache, an earlier Containers choice, no lease, a folded sandbox card, and a fresh course disk without l3afpad or tree. The handout index.html contains `<h1>Field guide</h1>`. Use the public guide through the released frame check. Use the neutral Linux Lab / Console Backoffice mastheads. Keep names and client addresses within the demo class. Rest the pointer on each result. Hold the evidence at readable size. Replace [elapsed] with the real wall time removed. For an unexpected idle wait over three seconds, label the cut with its operation and elapsed time. Times below are edit targets; set final offsets from the timed rehearsal. Voice offsets below are seconds from the action cue. Match each result line to its first readable frame. Adjust the edit to the approved voice in rehearsal. AINA denotes Aina’s screen; she has no spoken part. EDIT is the coverage appendix; stop capture before it. Boot the practice disk once off camera to install Node. Keep the course packages absent. Record Start and the first prompt from raw frames even if the assistant briefly covers the console._

1. **LENA** **0:00** · Cover school sign-in with “Demo class: invented people”. Reveal Lena’s welcome form in a profile with the course image cached and Containers saved as her last workshop. Voice at +0.8, +6.9 s. Sources: `deploy/README.md`.

   _On screen: Welcome, Lena and her invented school address are visible._

   **NARRATOR:** In Linux Lab, each student runs a Linux machine inside a browser tab.

   **LENA:** I’m Lena. Today I’m building a field guide for my Containers class.

2. **LENA** **0:12** · Leave the preselected Containers choice visible. Rest on the recording notice before clicking Start. Voice at +0.7, +8.8 s. Sources: `web/src/welcome.ts`.

   _On screen: Name, email, last workshop and the sentence about recording and instructor access are readable._

   **LENA:** I signed in with my school account. The form remembers my workshop. Before I start, there’s a recording notice.

   **LENA:** My instructor, Daniel, sees what I do in the lab.

3. **LENA** **0:25** · On Start, start the capture clock. Show Linux Lab, release and actual service lines for sign-in, terminal recording, desktop stream, private network and assistant. Show the summary only while its lines play: v1.20.1 writes it once, before the network and the assistant settle, so a line can still read joining or connecting. Then show the codewhale tab and its input briefly. Voice at +1.2, +7.2 s. Sources: `web/src/boot.ts`, `web/src/services.ts`, `web/src/recorder.ts`, `web/src/screencast.ts`.

   _On screen: The two recording services report live._

   **NARRATOR:** Each terminal makes a text recording under the workshop name.

   **NARRATOR:** The desktop sends one picture each second. Lena’s other browser tabs stay private.

4. **LENA** **0:38** · Use an edit caption over the console with the raw Start-to-first-prompt time and “Course image cached”. The product’s Booted in value starts at page load. Check “about a second” against that measured interval. If it differs, replace the duration with a pickup from those frames and update captions before approval of the take. Label any shortened wait “Boot · [elapsed]”. Voice at +1.2, +8.3 s. Sources: `docs/0.product/8.specifications.md`. _(The recording shortens this wait.)_

   _On screen: The first ready prompt and measured time are visible together. The clock excludes time on the form._

   **LENA:** Under a second from Start to the prompt, with the course image cached.

   **NARRATOR:** The machine started behind the welcome form.

5. **LENA** **0:50** · Click Lena’s name on the top bar. Frame version, Containers, Recorded and her account menu, including school sign-in and the recording explanation. Dismiss the menu. Voice at +3.2 s. Sources: `docs/0.teaching/1.first-lab.md`.

   _On screen: The workshop, identity and recording notice agree with the welcome form._

   **LENA:** Recorded stays beside my name. The account menu tells me what that means.

6. **LENA** **1:01** · Bring codewhale forward again. Hold its ready input without typing. Click console. Run the two checks below. Voice at +1.5, +8.9 s. Sources: `docs/0.product/4.features.md`, `web/src/boot.ts`, `web/src/codewhale.ts`.

   ```
   uname -r && cat /etc/os-release
   ```

   _On screen: Kernel release 7.3 and Debian 13 are legible on the same terminal._

   **LENA:** My assistant has a tab already. First, what system am I running?

   **NARRATOR:** Linux 7.3 and Debian 13, running on Lena’s own computer.

## 1. The apps of the course (the student's screen)

_F2 · 1:15 to 2:10._

1. **LENA** **1:15** · Click Launcher in the Dock. Frame System and all ten catalogue groups. Keep headings readable, scrolling once if needed. Voice at +0.9, +7.5 s. Sources: `web/src/components/Launcher.tsx`, `web/src/components/Installer.tsx`.

   _On screen: System plus AI, Tools, Runtimes, Servers, Linux, Browsers, Desktop, Games, Media and Graphics appear._

   **LENA:** I need an editor for my page. Here’s the catalogue my school chose.

   **NARRATOR:** A lab without a catalogue shows just the system apps.

2. **LENA** **1:27** · Open Desktop. Click l3afpad once. Open the installer log if collapsed. Capture real package output, current step and progress bar. Cut the download with “Editor packages · [elapsed]”. Voice at +1.8, +9 s. Sources: `web/src/components/Installer.tsx`, `web/src/components/Launcher.tsx`, `web/src/apps/desktop/`. _(The recording shortens this wait.)_

   _On screen: Download and install steps lead to an actual l3afpad window._

   **LENA:** One click starts the install. I’ll open the package log.

   **NARRATOR:** The installer shows which step the machine has reached.

3. **LENA** **1:41** · Focus the editor, then reopen Launcher → Desktop. Frame l3afpad’s running dot with the window behind it. Leave it open for F3. Voice at +2.5 s. Sources: `web/src/wayland.ts`, `web/src/apps/desktop/`.

   _On screen: The Linux editor has a window on Lena’s desktop and a running mark on its tile._

   **LENA:** There’s my editor. The dot on its tile means it’s running.

4. **LENA** **1:50** · Open Launcher → Linux → htop. Show its own Terminal window and process rows with no installer. Return to Linux and hover the dim Kubernetes tile on this one-CPU machine. Voice at +1.6, +7.7, +14.8 s. Sources: `web/src/components/Installer.tsx`, `web/src/components/Launcher.tsx`, `web/src/apps/linux/`.

   _On screen: htop displays running processes. The Kubernetes tooltip gives the two-CPU requirement._

   **LENA:** The process viewer opens in its own terminal.

   **NARRATOR:** It came with the course image. There’s no package download here.

   **LENA:** Kubernetes is dim. Its tip says I need two processors.

## 2. Build the course site (the student's screen)

_F3 · 2:10 to 4:49._

1. **LENA** **2:10** · In Terminal click + to create the exercise tab. Run the command, then run ls missing-page to show a failed exit status and ll for success. Read the user, folder, branch, status and icons. Keep this shell in ~/field-guide. Voice at +1.4, +8.9 s. Sources: `web/src/terminals.ts`, `web/src/termtabs.ts`, `web/src/components/TerminalTabs.tsx`, `guest/distro/debian/rootfs/etc/profile.d/kw-prompt.sh`, `guest/distro/debian/build.sh`, `deploy/README.md`, `docs/0.teaching/1.first-lab.md`.

   ```
   mkdir -p ~/field-guide && cd ~/field-guide && git init -b class
   ```

   _On screen: The new shell prompt shows field-guide and branch class. The status changes from a cross to a tick._

   **LENA:** A new tab for the site. There’s room for nine beside the console.

   **LENA:** My prompt shows the folder, Git branch and whether my last command worked.

2. **LENA** **2:25** · Drop the host handout index.html containing `<h1>Field guide</h1>` directly on that waiting exercise shell. Run ll. Frame its filename and the prompt path together. Send the drop from the rig. Keep the host file manager off screen. Voice at +1.4, +8.9 s. Sources: `guest/distro/debian/rootfs/etc/profile.d/kw-shell.sh`, `web/src/drop.ts`, `web/src/components/applets/Transfers.tsx`, `docs/0.teaching/1.first-lab.md`.

   ```
   ll
   ```

   _On screen: index.html appears in ~/field-guide in the exercise tab._

   **LENA:** I’ll drop my instructor’s handout on the shell that’s in my course folder.

   **NARRATOR:** There’s the file. Sent from the Transfers panel, it would go to Downloads.

3. **LENA** **2:40** · With the exercise tab focused press Ctrl-A, then Shift-N. Move and resize this separate check terminal, maximize to inspect it, then restore it beside the editor. Voice at +1.5, +9.4 s. Sources: `web/src/components/TerminalTabs.tsx`, `web/src/wm.ts`, `docs/0.teaching/1.first-lab.md`.

   _On screen: Two distinct shells remain available._

   **LENA:** A separate terminal for checks. I’ll put it where I can read the output.

   **LENA:** That leaves my exercise tab free.

4. **LENA** **2:53** · In the open editor choose File → Open and enter /home/user/field-guide/index.html. Change the heading to <h1>Container field guide</h1> and save. Voice at +2, +8.3 s. Sources: `web/src/components/TerminalTabs.tsx`, `web/src/wm.ts`, `docs/0.teaching/1.first-lab.md`.

   _On screen: The editor shows the saved heading._

   **LENA:** Here’s the page from the handout.

   **LENA:** I’ll save a title I can recognize when the server sends it back.

5. **LENA** **3:08** · Back in the exercise shell install tree, absent at setup. If package lists need refresh, run sudo apt-get update first. Label the real internet wait “Package download · [elapsed]”. Run tree . after install. Voice at +1.6, +9.1 s. Sources: `guest/distro/debian/build.sh`, `docs/1.sdk/4.network.md`, `docs/0.teaching/1.first-lab.md`. _(The recording shortens this wait.)_

   ```
   sudo apt-get install -y tree
   ```

   _On screen: The package manager installs tree. Its output lists index.html directly under the course folder._

   **LENA:** I want a tree view of the files my server will read.

   **NARRATOR:** Lena installs the missing tool with administrator rights inside her own lab.

6. **LENA** **3:23** · Start the named container from that same folder. Capture the real registry download with “Container image download · [elapsed]”. After its ID appears run curl -s localhost:8080/ in the separate check window. Minimize that window after the heading arrives. Voice at +1, +8.1, +13.4 s. Sources: `guest/distro/debian/build.sh`, `deploy/README.md`, `docs/1.sdk/4.network.md`, `docs/0.teaching/1.first-lab.md`. _(The recording shortens this wait.)_

   ```
   docker run -d --name guide -p 8080:80 -v "$PWD:/usr/share/nginx/html:ro" nginx:alpine
   ```

   _On screen: Docker returns the ID and curl prints Container field guide._

   **LENA:** One nginx container, with my folder as its web root. Compose is here too.

   **NARRATOR:** The machine in her browser pulls that image straight from the internet.

   **LENA:** My check in the second window gets the heading back.

7. **LENA** **3:41** · Click Ports in the top bar after port discovery. Label any shortened poll “Port discovery · [elapsed]”. Hold the process or owner, listening interface and :8080. Click Open on that row. Voice at +1.9, +9.5 s. Sources: `web/src/components/applets/Ports.tsx`, `web/src/preview.ts`, `web/src/components/Preview.tsx`, `docs/0.teaching/1.first-lab.md`. _(The recording shortens this wait.)_

   _On screen: The guest Browser window opens on 8080 and renders the same course heading._

   **LENA:** Ports found my server on 8080. I’ll open it from here.

   **LENA:** There’s the page, in a browser window inside the lab.

8. **LENA** **3:56** · Snap Browser to the left edge, the editor to the upper-right and the exercise terminal to the lower-right. Voice at +2.7 s. Sources: `web/src/wm.ts`, `web/src/wmsnap.ts`, `web/src/components/Preview.tsx`, `docs/0.teaching/1.first-lab.md`.

   _On screen: The course file, shell and served page are visible together._

   **LENA:** Page on the left, editor above the terminal. Now I can watch both.

9. **LENA** **4:06** · Save <h1>Lena’s field guide</h1> in index.html. Reload inside Browser. Restore and close only the spare check window. Voice at +1.3, +8.4 s. Sources: `web/src/wm.ts`, `web/src/wmsnap.ts`, `web/src/components/Preview.tsx`, `docs/0.teaching/1.first-lab.md`.

   _On screen: The served page changes to Lena’s field guide._

   **LENA:** I’ll give the guide my name, save the file and reload the page.

   **LENA:** There’s the new heading. I’m done with the extra shell for checks.

10. **LENA** **4:20** · Dock → Launcher. Type web and click Web. In its address field enter https://linuxlab.oriolrius.me/teaching/first-lab and submit. Use the actual frame check and public page. Label a shortened load “Guide load · [elapsed]”. Voice at +1.7, +10.4 s. Sources: `web/src/components/Launcher.tsx`, `web/src/components/Web.tsx`, `web/src/webview.ts`, `backoffice/frame.go`, `docs/0.teaching/1.first-lab.md`. _(The recording shortens this wait.)_

   _On screen: Web shows “Your first lab”. The guest Browser still shows Lena’s own site._

   **LENA:** The next step is in the public student guide. I’ll open it beside my site.

   **NARRATOR:** The Web window checks the address before it loads the guide.

11. **LENA** **4:36** · In the public page scroll to Type your first commands. Select and copy pwd. Paste into the original exercise tab and press Enter. Voice at +1.2, +8.2 s. Sources: `web/src/components/applets/Transfers.tsx`, `docs/0.teaching/1.first-lab.md`.

   ```
   pwd
   ```

   _On screen: The copied three letters appear at the prompt, followed by /home/user/field-guide._

   **LENA:** I’ll copy this command from the guide and paste it into my terminal.

   **LENA:** Good. I’m still in the folder that my container serves.

## 3. Get help (both screens)

_F4 · 4:49 to 6:21._

1. **LENA** **4:49** · In the exercise tab type the misspelled container name below. Keep the actual Docker error visible. Start “Why can’t Docker find it?” on the error. Click codewhale. Voice at +3.5, +8.8 s. Sources: `web/src/codewhale.ts`, `deploy/README.md`.

   ```
   docker exec guid cat /usr/share/nginx/html/index.html
   ```

   _On screen: Docker reports that container guid does not exist. The assistant tab is ready._

   **LENA:** One more check from inside the container. Why can’t Docker find it?

   **NARRATOR:** Her assistant has its own key. The first boot installed Node for it.

2. **LENA** **5:04** · Click in the Codewhale input with the mouse. Type the question below and submit. Keep the real exchange throughout. Use no prepared output. Voice at +2.2 s. Sources: `web/src/codewhale.ts`.

   ```
   Docker says “No such container: guid”. What did I get wrong?
   ```

   _On screen: Lena’s own question is visible in the selected tab._

   **LENA:** I’ll click in the assistant and ask about the error I just got.

3. **LENA** **5:13** · Show the real model’s sentence before its action, the program-control notice, the separate visible terminal as input arrives, the actual command output, and its explanation. Keep each complete tool step. Label any shortened wait “Assistant response · [elapsed]”. Reject a take with fabricated, hidden or chained steps. Check frames of the real reply for host names or recording paths. If the natural prompt fails in rehearsal, report it and revise the scene; never add instructions to force a tool call. Voice at +1.4, +8.5, +16.2 s. Sources: `web/src/kwterm.ts`, `web/src/codewhale.ts`. _(The recording shortens this wait.)_

   _On screen: Lena can follow the command and its result. The program notice identifies program input without Daniel’s name._

   **LENA:** That notice says a program is typing. I can watch it work.

   **NARRATOR:** The lab asks for one command per step, with an explanation before and after.

   **NARRATOR:** It asks for a pause after about five steps. The assistant still has full rights.

4. **LENA** **5:36** · Keep the assistant’s actual pause and question after its checks. Return to the exercise tab. Lena herself types the correctly named command. Voice at +1.9, +8.9 s. Sources: `web/src/kwterm.ts`, `web/src/codewhale.ts`.

   ```
   docker exec guide cat /usr/share/nginx/html/index.html
   ```

   _On screen: The assistant waits for Lena. The terminal prints the saved HTML heading._

   **LENA:** Guide, with an e. I’ll make that correction myself.

   **LENA:** There’s the heading from the file inside my container.

5. **DANIEL** **5:50** · In Daniel’s backoffice open Lena’s live exercise terminal. Click Take control. Frame Lena’s named notice. In the message box send the command below. Hold its output and click Release control. Show Lena’s release notice. Voice at +1.1, +7.2, +13.6 s. Sources: `web/src/control.ts`.

   ```
   curl -s localhost:8080/
   ```

   _On screen: Daniel Reyes appears at take and release. The command appears verbatim and returns Lena’s heading._

   **NARRATOR:** Her instructor, Daniel, has the exercise terminal open in the backoffice.

   **DANIEL:** Nice fix, Lena. Let’s see what the server sends to a reader.

   **LENA:** Your name’s on the notice, and your command just returned my page.

6. **LENA** **6:09** · On Lena’s screen after release, run ll ~/field-guide in the exercise tab as the last history entry. Click that tab’s close button. Hold the confirmation and accept. Leave the lab page open. Voice at +0.8, +6.9 s. Sources: `web/src/components/TerminalTabs.tsx`, `web/src/control.ts`.

   _On screen: The exercise tab closes after confirmation. Her saved files remain on disk._

   **LENA:** Daniel let go. I’ll list my files once more before closing this shell.

   **LENA:** There’s the confirmation. I’ve finished the exercise, so I’ll close the tab.

## 4. Your work stays (the student's screen)

_F5 · 6:21 to 7:06._

1. **LENA** **6:21** · Cold-reload this lab page without a suspended session. Label the wait “Cold boot · [elapsed]”. In a new interactive shell press Up before running any other command. Hold the recalled ll ~/field-guide unexecuted, then press Enter. Voice at +1.4, +9 s. Sources: `guest/distro/debian/rootfs/etc/profile.d/kw-prompt.sh`, `.agents/data-disk.md`, `web/src/data.ts`, `docs/0.product/11.faq.md`. _(The recording shortens this wait.)_

   _On screen: The Up key recalls ll ~/field-guide; Enter lists index.html._

   **LENA:** A fresh boot closed my windows. Does the shell remember my last command?

   **LENA:** There’s the listing again. My course file is still here.

2. **LENA** **6:35** · Start the installed editor directly from the console using the command below. Read the actual saved HTML in the reopened window. Voice at +1.6, +9.5 s. Sources: `.agents/web.md`, `docs/0.product/8.specifications.md`.

   ```
   l3afpad ~/field-guide/index.html
   ```

   _On screen: l3afpad opens with “Lena’s field guide”. No new installation is needed._

   **LENA:** My editor stayed installed. I’ll open the file from the shell this time.

   **NARRATOR:** Without a catalogue, students can install the same editor with apt.

3. **LENA** **6:50** · Show a caption over the saved heading. “JSPI required · Chrome / Edge 137+ · Firefox 153+ · Safari / iOS 27+”. Keep it readable through the voice line. Voice at +0.6, +5, +11.1 s. Sources: `docs/0.product/8.specifications.md`.

   _On screen: The version requirements and the saved course file are both legible._

   **NARRATOR:** The work stays in this browser on this computer.

   **NARRATOR:** The processor is emulated. Heavy calculations run much slower than on a physical machine.

   **NARRATOR:** The lab needs a recent browser. The supported versions are on screen.

## 5. Close (the student's screen)

_F6 · 7:06 to 7:22._

1. **LENA** **7:06** · Hold Lena’s desktop with the reopened file visible. Voice at +1.5, +9.1 s. Sources: `docs/0.teaching/1.first-lab.md`.

   _On screen: The field guide stays on screen._

   **LENA:** That’s my site, from a handout to a page my instructor could read.

   **NARRATOR:** In part two Lena takes her work to another computer and repairs a failed boot.

2. **EDIT** End capture at 7:22.

## Row id → scene → line or action

12.3 seconds per primary live row on average. Times mark the action start. Add the voice offsets shown above for the spoken cues.

| Row id | Scene | Time | Line or action |
| --- | --- | --- | --- |
| A3 | F2<br>F2 | 1:27<br>1:41 | Action 2 and voice · `s01-the-apps-of-the-course.2`, `s01-the-apps-of-the-course.3`<br>Action 3 and voice · `s01-the-apps-of-the-course.4` |
| A6 | F2 | 1:50 | Action 4 and voice · `s01-the-apps-of-the-course.5`, `s01-the-apps-of-the-course.6`, `s01-the-apps-of-the-course.7` |
| C01 | F1<br>F1 | 0:00<br>0:12 | Voice · `s00-join.0`<br>Voice · `s00-join.2` |
| C02 | F1 | 0:12 | Action 2 and voice · `s00-join.2`, `s00-join.3` |
| C03 | F1 | 0:12 | Action 2 and voice · `s00-join.2`, `s00-join.3` |
| C05 | F1 | 0:25 | Action 3 and voice · `s00-join.4`, `s00-join.5` |
| C06 | F1 | 0:50 | Action 5 and voice · `s00-join.8` |
| C07 | F1 | 0:50 | Action 5 and voice · `s00-join.8` |
| C09 | F1 | 0:38 | Action 4 and voice · `s00-join.6`, `s00-join.7` |
| C10 | F3 | 2:10 | Action 1 and voice · `s02-build-the-course-site.0`, `s02-build-the-course-site.1` |
| C109 | F5 | 6:35 | Action 2 and voice · `s04-your-work-stays.2`, `s04-your-work-stays.3` |
| C11 | F3<br>F3<br>F4 | 2:10<br>2:40<br>6:09 | Action 1 and voice · `s02-build-the-course-site.0`, `s02-build-the-course-site.1`<br>Action 3 and voice · `s02-build-the-course-site.4`, `s02-build-the-course-site.5`<br>Action 6 and voice · `s03-get-help.11`, `s03-get-help.12` |
| C115 | F1 | 0:25 | Action 3 and voice · `s00-join.4` |
| C116 | F1 | 0:25 | Action 3 and voice · `s00-join.5` |
| C117 | F5 | 6:50 | Voice · `s04-your-work-stays.5` |
| C12 | F3 | 2:10 | Action 1 and voice · `s02-build-the-course-site.0`, `s02-build-the-course-site.1` |
| C13 | F3 | 2:25 | Action 2 and voice · `s02-build-the-course-site.2`, `s02-build-the-course-site.3` |
| C15 | F3 | 4:36 | Action 11 and voice · `s02-build-the-course-site.20`, `s02-build-the-course-site.21` |
| C16 | F3 | 2:25 | Action 2 and voice · `s02-build-the-course-site.2`, `s02-build-the-course-site.3` |
| C17 | F3 | 2:25 | Voice · `s02-build-the-course-site.3` |
| C21 | F5 | 6:21 | Action 1 and voice · `s04-your-work-stays.0`, `s04-your-work-stays.1` |
| C22 | F1 | 1:01 | Action 6 and voice · `s00-join.9`, `s00-join.10` |
| C23 | F3<br>F3 | 2:10<br>3:23 | Action 1 and voice · `s02-build-the-course-site.0`, `s02-build-the-course-site.1`<br>Action 6 and voice · `s02-build-the-course-site.10`, `s02-build-the-course-site.11`, `s02-build-the-course-site.12` |
| C24 | F3 | 3:23 | Action 6 and voice · `s02-build-the-course-site.10`, `s02-build-the-course-site.11`, `s02-build-the-course-site.12` |
| C25 | F3 | 3:08 | Action 5 and voice · `s02-build-the-course-site.8`, `s02-build-the-course-site.9` |
| C27 | F4 | 4:49 | Voice · `s03-get-help.1` |
| C34 | F3<br>F3<br>F3 | 2:40<br>2:53<br>4:06 | Action 3 and voice · `s02-build-the-course-site.4`, `s02-build-the-course-site.5`<br>Action 4 and voice · `s02-build-the-course-site.6`, `s02-build-the-course-site.7`<br>Action 9 and voice · `s02-build-the-course-site.16`, `s02-build-the-course-site.17` |
| C35 | F3 | 3:56 | Action 8 and voice · `s02-build-the-course-site.15` |
| C38 | F2<br>F3 | 1:15<br>4:20 | Action 1 and voice · `s01-the-apps-of-the-course.0`, `s01-the-apps-of-the-course.1`<br>Action 10 and voice · `s02-build-the-course-site.18`, `s02-build-the-course-site.19` |
| C39 | F2<br>F2<br>F2 | 1:15<br>1:27<br>1:50 | Action 1 and voice · `s01-the-apps-of-the-course.0`, `s01-the-apps-of-the-course.1`<br>Action 2 and voice · `s01-the-apps-of-the-course.2`, `s01-the-apps-of-the-course.3`<br>Action 4 and voice · `s01-the-apps-of-the-course.5`, `s01-the-apps-of-the-course.6`, `s01-the-apps-of-the-course.7` |
| C40 | F2 | 1:41 | Action 3 and voice · `s01-the-apps-of-the-course.4` |
| C57 | F3 | 3:41 | Action 7 and voice · `s02-build-the-course-site.13`, `s02-build-the-course-site.14` |
| C60 | F3 | 4:20 | Action 10 and voice · `s02-build-the-course-site.18`, `s02-build-the-course-site.19` |
| C61 | F3<br>F3 | 3:41<br>4:06 | Action 7 and voice · `s02-build-the-course-site.13`, `s02-build-the-course-site.14`<br>Action 9 and voice · `s02-build-the-course-site.16`, `s02-build-the-course-site.17` |
| C62 | F3<br>F3 | 3:08<br>3:23 | Action 5 and voice · `s02-build-the-course-site.8`, `s02-build-the-course-site.9`<br>Action 6 and voice · `s02-build-the-course-site.10`, `s02-build-the-course-site.11`, `s02-build-the-course-site.12` |
| C69 | F1<br>F4<br>F4 | 1:01<br>4:49<br>5:04 | Action 6 and voice · `s00-join.9`, `s00-join.10`<br>Action 1 and voice · `s03-get-help.0`, `s03-get-help.1`<br>Action 2 and voice · `s03-get-help.2` |
| C70 | F4 | 5:13 | Action 3 and voice · `s03-get-help.3` |
| C71 | F4<br>F4 | 5:13<br>5:36 | Action 3 and voice · `s03-get-help.3`, `s03-get-help.4`, `s03-get-help.5`<br>Action 4 and voice · `s03-get-help.6`, `s03-get-help.7` |
| C72 | F4 | 5:04 | Action 2 and voice · `s03-get-help.2` |
| C74 | F4<br>F4 | 5:50<br>6:09 | Action 5 and voice · `s03-get-help.8`, `s03-get-help.9`, `s03-get-help.10`<br>Action 6 and voice · `s03-get-help.11`, `s03-get-help.12` |
| C75 | F4 | 5:50 | Action 5 and voice · `s03-get-help.8`, `s03-get-help.9`, `s03-get-help.10` |
| C77 | F5 | 6:21 | Action 1 and voice · `s04-your-work-stays.0`, `s04-your-work-stays.1` |
| C94 | F5 | 6:50 | Voice · `s04-your-work-stays.6` |
| C95 | F5 | 6:50 | Voice · `s04-your-work-stays.4` |
