<!--
SPDX-License-Identifier: GPL-2.0-or-later
Copyright (C) 2026 Oriol Rius

Made from script.json by tools/screenplay.mjs. Change script.json, not this file.
-->

# Linux Lab: Share, move and recover

Three voices: **NARRATOR** (product guide, 231 words), **DANIEL** (workshop instructor, 34 words), **LENA** (workshop student, 462 words). 727 words in all.

## 0. Your machine on the school's network (both screens)

_R1 · 0:00 to 1:25. Prepare Lena’s first profile with guide running on 8080, the saved heading “Lena’s field guide”, an active assistant and an htop terminal. Open Settings. Right-click its Dock tile and remove the pin before the take; leave Settings running. Use a fresh second profile for the library and Aina’s third display for the network check. Off camera run aws/step.sh reset console on a clean take database. Lena has no lease. Aina already has a lease in this fixture: capture only her Network panel and terminal, with her cloud card outside the frame throughout R1. Check the first and last transition frames. No cloud amount appears before R8. Confirm zero in both aws/step.sh blocked counters before and after the take. Never press Credentials or Open console. Use the neutral Linux Lab / Console Backoffice mastheads. Keep names and client addresses within the demo class. Rest the pointer on each result. Hold the evidence at readable size. Replace [elapsed] with the real wall time removed. For an unexpected idle wait over three seconds, label the cut with its operation and elapsed time. Times below are edit targets; set final offsets from the timed rehearsal. Voice offsets below are seconds from the action cue. Match each result line to its first readable frame. Adjust the edit to the approved voice in rehearsal. AINA denotes Aina’s screen; she has no spoken part. EDIT is the coverage appendix; stop capture before it. Use a demo device name for Daniel on every device list. Replace TEST_IP with the permitted test server address and NODE_IP with Lena’s address from this take wherever used._

1. **LENA** **0:00** · Show “Demo class: invented people”. Reveal Lena’s running course site and open Network from the top bar. Record the private node name and IPv4 for R6. Frame network mode, path, selected exit and devices. Voice at +0.5, +6.6, +11.2 s. Sources: `web/src/components/TailscalePanel.tsx`, `web/src/components/applets/Network.tsx`.

   _On screen: The course heading and the named exit node are readable. The device list includes Daniel’s computer and the exit._

   **NARRATOR:** Lena’s Linux Lab machine runs in her browser. Her course site runs in a container.

   **LENA:** Daniel, could you read my field guide from your computer?

   **LENA:** Here’s the way out of my machine, through our school’s exit node.

2. **LENA** **0:16** · In the console run ping -c 2 followed by traceroute -n -m 6 -w 1 against the same numeric IPv4 of W5’s permitted local test server. Substitute the actual test address for TEST_IP in both commands. Hold the destination hop and prior echo replies. Then run which git curl ssh mtr tmux python3 kubectl and hold its paths. Frame the short command and its results together. Lena’s first line starts on the first echo reply; the narrator’s line starts on the paths. Voice at +5.5, +14.6, +18.9 s. Sources: `deploy/README.md`, `web/src/tailscale.ts`, `guest/distro/debian/build.sh`.

   ```
   ping -c 2 TEST_IP && traceroute -n -m 6 -w 1 TEST_IP
   ```

   _On screen: Both commands reach the test server. The Network panel names the exit. The trace can report numeric hops._

   **LENA:** Ping gets an answer. Traceroute gets all the way to our test server.

   **NARRATOR:** The paths below are tools already installed in Lena’s course image.

   **LENA:** SSH gets me to other servers. For files I use SCP or SFTP.

3. **DANIEL** **0:40** · From Daniel’s joined instructor computer open http:// plus the exact DNS name from Lena’s panel plus :8080/. Keep the address visible. Voice at +1.2, +7.2, +11.5 s. Sources: `web/src/tailscale.ts`, `backoffice/tailnet.go`.

   _On screen: The matching node name and “Lena’s field guide” appear together._

   **DANIEL:** Give me the machine name from your Network panel, Lena.

   **LENA:** Try it on port 8080.

   **DANIEL:** I’ve got your field guide. Let’s see who else can read it.

4. **AINA** **0:57** · Show Aina’s own labelled window. Open her Network device list. At her prompt try the same service using Lena’s numeric IP in place of NODE_IP. Hold its actual timeout. Cut directly to the cropped Network panel; keep the cloud widget outside both the shot and transitions. Voice at +2.6, +12.6, +21.1 s. Sources: `deploy/README.md`.

   ```
   curl --noproxy '*' --connect-timeout 3 http://NODE_IP:8080/
   ```

   _On screen: Daniel and the exit appear in Aina’s list. Lena is absent. The address that served Daniel gives Aina no response._

   **NARRATOR:** Aina’s device list shows the instructor and the exit node. Look for Lena.

   **NARRATOR:** No Lena. What if Aina types her address directly?

   **NARRATOR:** The request times out. Daniel reached the page, but another student can’t.

## 1. The desktop and the keys (the student's screen)

_R2 · 1:25 to 2:15._

1. **LENA** **1:25** · With htop already running in its own terminal, press Ctrl-A and release. Hold the keyboard picture and hints. Press the lit digit for htop’s tab. Frame its foreground program name. Voice at +1.3, +8.6 s. Sources: `web/src/keys.ts`, `web/src/components/KeysHud.tsx`, `web/src/termtabs.ts`.

   _On screen: The HUD disappears and the matching numbered tab with htop comes forward._

   **LENA:** Control A shows the keys. I’ll use the number for my process viewer.

   **LENA:** There’s its name on the tab.

2. **LENA** **1:37** · Focus the Browser window. Press Ctrl-A then Left. In the Dock right-click the running, unpinned Settings tile with its dot. Click Keep in Dock and reopen the menu to show its changed state. Voice at +1.3, +8.8 s. Sources: `web/src/keys.ts`, `web/src/components/Dock.tsx`, `web/src/components/DockStack.tsx`.

   _On screen: Browser snaps left. The app now has a pin in the Dock._

   **LENA:** An arrow puts the browser on one side. That dot means Settings is running.

   **LENA:** I’ll pin it here. I’ll need it again before I move.

3. **LENA** **1:51** · Open Settings → Desktop. Select GNOME, KDE Plasma and Windows 2000 in turn. Hold the changed layout with work open each time. Restore the lab theme, which the demo stack lists as “Campus”. Click Reload inside the guest Browser. Voice at +2, +9.8, +18.1 s. Sources: `web/src/components/DesktopSettings.tsx`.

   _On screen: Three different desktops frame the open site. A fresh request on 8080 returns Lena’s field guide after the last switch._

   **LENA:** Different desktop, same open windows. This one looks like Windows 2000.

   **NARRATOR:** The school sets the look. Lena can choose a desktop she knows.

   **LENA:** Back to ours. Reload the page, and the server still answers.

## 2. Check the machine (the student's screen)

_R3 · 2:15 to 3:20._

1. **LENA** **2:15** · While the container handles a request, click CPU, Memory and Disk in turn. Hold each panel with its units readable. Voice at +0.5, +5.9 s. Sources: `web/src/components/applets/Cpu.tsx`, `web/src/components/applets/Memory.tsx`, `web/src/components/applets/Disk.tsx`.

   _On screen: CPU activity, used memory, disk use and disk reads and writes appear._

   **LENA:** Before I move this site, I want to know what it needs.

   **LENA:** Look at the meters while the server handles a request.

2. **LENA** **2:25** · Open Control Center. Hold state and uptime. Click System. Under Overview find the actual nginx process. Keep process name and resource columns together. Voice at +0.6, +4.7 s. Sources: `web/src/components/ControlCenter.tsx`, `web/src/components/Overview.tsx`.

   _On screen: Running, time since boot and the web server process are legible._

   **LENA:** Here’s how long my machine has been running.

   **LENA:** In the process list there’s nginx, the program that actually serves my page.

3. **LENA** **2:35** · In System click Environment, then Kernel log. Frame only neutral nonsecret system details. Click Copy diagnostics and hold its confirmation without pasting the clipboard. Exclude host paths and identifying user-agent strings from the frame. Voice at +0.3, +5.3 s. Sources: `web/src/components/SystemInfo.tsx`.

   _On screen: Environment values, real kernel messages and copy confirmation are visible in order._

   **LENA:** If something goes wrong, these messages tell me what the kernel saw.

   **NARRATOR:** One click copies the diagnostics for the person who runs the lab.

4. **LENA** **2:45** · Settings → Machine. Read CPUs, memory and swap. Note original CPU count, change it by one and point to the pending mark. Restore the exact original count before leaving. Voice at +0.8, +7 s. Sources: `web/src/components/Options.tsx`.

   _On screen: The pending mark appears on change and clears on restore._

   **LENA:** A second processor would let me try Kubernetes. That change needs a reboot.

   **LENA:** I’ll put it back until I’ve moved my site.

5. **LENA** **2:56** · Open Display and sound. Frame the selected terminal font and size without changing either. Voice at +0.7, +5.7 s. Sources: `web/src/components/Options.tsx`, `web/src/components/applets/Serial.tsx`, `docs/1.sdk/17.serial.md`, `web/src/components/applets/Bluetooth.tsx`, `docs/1.sdk/18.bluetooth.md`, `web/src/components/applets/Usb.tsx`, `docs/1.sdk/19.usb.md`.

   _On screen: The font and size settings are legible._

   **LENA:** The terminal font and size are mine to set. I’ll keep these.

   **NARRATOR:** Compatible browsers also connect serial devices, Bluetooth Low Energy devices and USB hardware.

6. **LENA** **3:07** · Open Settings → Storage. Hold disk size, the site storage bar with limit and actual status. Keep the indicator color and its text legible. Voice at +1, +7 s. Sources: `web/src/components/StorageQuota.tsx`, `web/src/components/Options.tsx`.

   _On screen: This browser reports either persistent or best effort. Capture the real result._

   **LENA:** And where’s the work itself? Storage shows what this browser keeps.

   **NARRATOR:** Persistent storage has protection. With best effort, the browser can reclaim space under pressure.

## 3. Stop and come back (the student's screen)

_R4 · 3:20 to 3:50._

1. **LENA** **3:20** · At a fresh terminal run the counter. Let at least three values print. Click Control Center → Suspend. Record the last displayed number and hold the stopped state. Leave this counter terminal in front through Resume. Voice at +1.9, +10 s. Sources: `web/src/session.ts`, `web/src/components/ControlCenter.tsx`.

   ```
   i=0; while true; do echo "$i"; i=$((i+1)); sleep 1; done
   ```

   _On screen: The terminal stops printing. Resume is available._

   **LENA:** Before moving, I’ll stop here for a moment. Watch the last number.

   **LENA:** Suspend. The terminal has stopped counting.

2. **LENA** **3:34** · Click Resume. Label any shortened wait “Resume · [elapsed]”. Show the last old number followed by its successor. Stop the loop with Ctrl-C. Show the codewhale tab. Voice at +1.8, +9.6 s. Sources: `web/src/session.ts`, `web/src/components/ControlCenter.tsx`, `web/src/autosuspend.ts`, `web/src/components/Options.tsx`. _(The recording shortens this wait.)_

   _On screen: The counter continues in sequence. The assistant tab is present again._

   **LENA:** Resume. There’s the next number, and my assistant tab is back too.

   **NARRATOR:** Phones and tablets suspend hidden tabs by default. On computers it’s a setting.

## 4. Take the work out (the student's screen)

_R5 · 3:50 to 4:30._

1. **LENA** **3:50** · In Lena’s first profile enter the two marker writes below. Read them back with cat ~/course-note /data/disk-note. Use sudo for the direct disk marker. Open Settings → Storage. Voice at +2.8, +13.3 s. Sources: `web/src/data.ts`, `web/src/components/Settings.tsx`.

   ```
   echo 'Home note 17' > ~/course-note && echo 'Disk note 42' | sudo tee /data/disk-note
   ```

   _On screen: The home marker reads “Home note 17”. The disk marker reads “Disk note 42”._

   **LENA:** I’ll leave a note in my home folder and another on the data disk.

   **LENA:** Remember those two numbers. I’ll look for both after the move.

2. **LENA** **4:10** · Click Export in Storage. Label the wait “Disk export · [elapsed]”. Show the completed local download and its nonzero size. Keep the file private for R6. Show the neutral filename and size in the browser download list; keep the host file manager off screen. Voice at +2.7, +12.7 s. Sources: `web/src/data.ts`, `web/src/components/Settings.tsx`, `web/src/wayland/copyout.ts`. _(The recording shortens this wait.)_

   _On screen: The export exists on the host. No exported contents appear in the recording._

   **LENA:** Export gives me one file with my whole disk. I’ll keep it private.

   **NARRATOR:** For just one or two files, a graphical file manager copies them out.

## 5. Move to a second computer (both screens)

_R6 · 4:30 to 5:45._

1. **LENA** **4:30** · Use Lena’s display for two labelled, separately stored profiles. Cut full-size between “First computer” and “The computer of the library”. Cover library sign-in with its plate. The seat dialog comes before welcome. Hold the first browser, OS, invented address and start time. Click Use this window; cut to the first window saving and ending, then back to the library welcome form. Select Containers and Start. Keep the course image download, first boot, Node setup and private-network join under “First boot on this computer · [elapsed]”. End on the ready library machine. Voice at +1.5, +9.5, +16.5 s. Sources: `web/src/seat.ts`, `web/public/ended.html`. _(The recording shortens this wait.)_

   _On screen: The old window stops. Only the library window runs Lena’s session._

   **LENA:** At the library my browser finds my other session. I recognize its start time.

   **LENA:** I’ll use this window. Watch the first machine save and stop.

   **NARRATOR:** This computer downloads the image and joins the course network on its first boot.

2. **LENA** **4:53** · In the library profile open Network and compare node name and IPv4 with the R1 frame. Verify off camera that the join-key count did not grow. At the shell run ll ~ then ls ~/field-guide/index.html. Voice at +1.6, +9.5 s. Sources: `docs/0.product/11.faq.md`, `web/src/tailscale.ts`, `backoffice/tailnet.go`.

   _On screen: The name and address match R1. The clean home listing has no field-guide folder and ls reports the missing file._

   **LENA:** My network name and address followed me. Did the course folder come too?

   **LENA:** No such file. My disk is still in the first browser.

3. **LENA** **5:08** · Settings → Storage → click “Import…”. Read the replacement warning, have the rig intercept Choose file and supply the private R5 export directly. Keep the native file chooser and host path out of every frame. Show the restart, cutting only the wait with “Import and restart · [elapsed]”. Voice at +1.3, +7.6 s. Sources: `web/src/data.ts`, `web/src/components/Settings.tsx`, `docs/0.product/9.security.md`. _(The recording shortens this wait.)_

   _On screen: The library profile boots from the imported disk._

   **LENA:** I’ll import my saved disk file on this library computer.

   **NARRATOR:** On a shared computer, export your work and reset the lab disk before leaving.

4. **LENA** **5:22** · Run the command below in the library shell. Then run docker start guide to restart the course container. If Docker startup takes time label “Container start · [elapsed]”. In W7 verify docker start guide, the imported mount and the page served to Daniel before accepting the move. Voice at +1.9, +9.5 s. Sources: `web/src/data.ts`, `web/src/components/Settings.tsx`, `docs/0.product/11.faq.md`. _(The recording shortens this wait.)_

   ```
   cat ~/course-note /data/disk-note && ls ~/field-guide/index.html
   ```

   _On screen: Both unique marker strings appear beside the saved file name. Docker reports guide._

   **LENA:** Both numbers match. The import brought my course folder back too.

   **LENA:** I’ll start the container again. Daniel, try that same address.

5. **DANIEL** **5:37** · On Daniel’s computer use the exact R1 saved address, with a fresh reload. Hold the real response and address bar together. Voice at +1.8 s. Sources: `web/src/tailscale.ts`, `backoffice/tailnet.go`.

   _On screen: Lena’s heading returns from the same name on port 8080 after the move._

   **DANIEL:** Same name, same heading. Your server is answering from the library computer.

## 6. When the system breaks (the student's screen)

_R7 · 5:45 to 6:45._

1. **LENA** **5:45** · Keep the library copy labelled “Imported practice copy”. In its console remove the shell on this disposable guest only, then use Control Center → Reboot and confirm. Label any cut “Reboot · [elapsed]”. Hold the automatic boot reason. Voice at +2.1, +11.4 s. Sources: `web/src/components/ControlCenter.tsx`, `.agents/data-disk.md`, `web/src/boot.ts`, `test/distro.test.ts`. _(The recording shortens this wait.)_

   ```
   sudo rm /bin/sh && sync
   ```

   _On screen: The console reports “kw-overlay: SAFE MODE: /bin/sh is missing”. Retain the original export._

   **LENA:** This is my practice copy. I’ll break it on purpose and try a reboot.

   **LENA:** The boot message names the missing shell.

2. **LENA** **6:01** · In the clean rescue shell run the command below. Frame both outputs. Read the actual reason first. If automatic recovery fails rehearsal, flag the change and use a clearly labelled manual safe boot and matching voice only after review. Voice at +1.8, +9.2 s. Sources: `.agents/data-disk.md`, `web/src/boot.ts`, `test/distro.test.ts`.

   ```
   cat /data/disk-note; cat ~/course-note
   ```

   _On screen: The direct disk marker prints. The home marker is missing in the clean system._

   **LENA:** The clean system sees my disk note. Where’s my home note?

   **NARRATOR:** The lab sets the changes aside. Lena gets a working shell for the repair.

3. **LENA** **6:17** · On this imported Debian disk remove only the overlay marker for the missing shell using the repair command. In Control Center click Reboot again. Label “Restart after repair · [elapsed]”. Voice at +2.3, +11.1 s. Sources: `.agents/data-disk.md`, `web/src/boot.ts`, `web/src/components/Settings.tsx`, `web/public/reset.html`, `test/distro.test.ts`. _(The recording shortens this wait.)_

   ```
   sudo rm -f /data/distros/debian/upper/bin/sh /data/distros/debian/upper/usr/bin/sh
   ```

   _On screen: The repaired guest starts normally. No SAFE MODE message appears._

   **LENA:** I’ll remove the mark hiding the shell, then start the machine again.

   **NARRATOR:** Reset would erase the disk. This repair keeps her changes.

4. **LENA** **6:34** · At the ordinary prompt in the library copy run the verification command. Voice at +3.3 s. Sources: `.agents/data-disk.md`, `web/src/boot.ts`, `test/distro.test.ts`.

   ```
   cat ~/course-note /data/disk-note
   ```

   _On screen: The home note “Home note 17” is readable again beside “Disk note 42”._

   **LENA:** Both notes again. Even the one in my home folder came back.

## 7. The cloud card, and log out (the student's screen)

_R8 · 6:45 to 7:28._

1. **LENA** **6:45** · Display “Local simulation: no real account, invented amounts” before changing the mock from no lease to active. Keep the label across the entire card shot. Label any cut “Sandbox lease update · [elapsed]”. Expand the desktop AWS Sandbox card. During the labelled cut run aws/step.sh lena-active off camera. Wait for Lena’s own card poll. Voice at +1.2, +9.1 s. Sources: `docs/0.product/10.deployment.md`, `docs/0.teaching/1.first-lab.md`, `backoffice/student_aws.go`, `deploy/README.md`. _(The recording shortens this wait.)_

   _On screen: Lena’s active lease, time left and spent against budget are visible._

   **NARRATOR:** This cloud sandbox is a local simulation. There’s no real account. The amounts are invented.

   **LENA:** My lease is active. Here’s how much time and budget I have left.

2. **LENA** **7:00** · Frame the expanded card with spend by service, the resources that bill and scan time under the same label. Voice at +0.8, +7.3 s. Sources: `docs/0.product/10.deployment.md`, `docs/0.teaching/1.first-lab.md`, `backoffice/student_aws.go`.

   _On screen: The active scanned lease has service detail, resource names and a scan time._

   **LENA:** That instance still costs money. The scan time tells me how fresh this is.

   **NARRATOR:** Terraform and the AWS command line come with the course image.

3. **LENA** **7:12** · Click Lena’s name → Log out, confirm and hold the save and neutral signed-out page. Keep simulation label until the card leaves the frame. Voice at +1.5, +8.8 s. Sources: `docs/0.teaching/1.first-lab.md`.

   _On screen: The session ends on the demo’s signed-out page._

   **LENA:** Log out. The machine saves my files before it signs me out.

   **NARRATOR:** Lena moved computers and repaired a broken system. She kept a disk file to carry home.

4. **EDIT** End capture at 7:28.

## Row id → scene → line or action

16.6 seconds per primary live row on average. Times mark the action start. Add the voice offsets shown above for the spoken cues.

| Row id | Scene | Time | Line or action |
| --- | --- | --- | --- |
| C04 | R6 | 4:30 | Action 1 and voice · `s05-move-to-a-second-computer.0`, `s05-move-to-a-second-computer.1`, `s05-move-to-a-second-computer.2` |
| C08 | R8 | 7:12 | Action 3 and voice · `s07-the-cloud-card-and-log-out.4`, `s07-the-cloud-card-and-log-out.5` |
| C100 | R3 | 3:07 | Action 6 and voice · `s02-check-the-machine.10`, `s02-check-the-machine.11` |
| C104 | R5 | 4:10 | Voice · `s04-take-the-work-out.3` |
| C110 | R6 | 5:08 | Voice · `s05-move-to-a-second-computer.6` |
| C14 | R3 | 2:56 | Action 5 and voice · `s02-check-the-machine.8`, `s02-check-the-machine.9` |
| C19 | R2 | 1:25 | Action 1 and voice · `s01-the-desktop-and-the-keys.0`, `s01-the-desktop-and-the-keys.1` |
| C20 | R2 | 1:25 | Action 1 and voice · `s01-the-desktop-and-the-keys.0`, `s01-the-desktop-and-the-keys.1` |
| C23 | R1 | 0:16 | Voice · `s00-your-machine-on-the-schools-network.4` |
| C26 | R8 | 7:00 | Voice · `s07-the-cloud-card-and-log-out.3` |
| C30 | R3 | 2:45 | Action 4 and voice · `s02-check-the-machine.6`, `s02-check-the-machine.7` |
| C33 | R7 | 5:45 | Action 1 and voice · `s06-when-the-system-breaks.0`, `s06-when-the-system-breaks.1` |
| C36 | R2 | 1:37 | Action 2 and voice · `s01-the-desktop-and-the-keys.2`, `s01-the-desktop-and-the-keys.3` |
| C37 | R2 | 1:37 | Action 2 and voice · `s01-the-desktop-and-the-keys.2`, `s01-the-desktop-and-the-keys.3` |
| C45 | R2 | 1:51 | Action 3 and voice · `s01-the-desktop-and-the-keys.4`, `s01-the-desktop-and-the-keys.5`, `s01-the-desktop-and-the-keys.6` |
| C54 | R3 | 2:15 | Action 1 and voice · `s02-check-the-machine.0`, `s02-check-the-machine.1` |
| C55 | R3 | 2:15 | Action 1 and voice · `s02-check-the-machine.0`, `s02-check-the-machine.1` |
| C56 | R1 | 0:00 | Action 1 and voice · `s00-your-machine-on-the-schools-network.0`, `s00-your-machine-on-the-schools-network.1`, `s00-your-machine-on-the-schools-network.2` |
| C59 | R3 | 2:25 | Action 2 and voice · `s02-check-the-machine.2`, `s02-check-the-machine.3` |
| C63 | R1 | 0:16 | Action 2 and voice · `s00-your-machine-on-the-schools-network.3`, `s00-your-machine-on-the-schools-network.4`, `s00-your-machine-on-the-schools-network.5` |
| C64 | R1<br>R6<br>R6 | 0:40<br>4:53<br>5:37 | Action 3 and voice · `s00-your-machine-on-the-schools-network.6`, `s00-your-machine-on-the-schools-network.7`, `s00-your-machine-on-the-schools-network.8`<br>Action 2 and voice · `s05-move-to-a-second-computer.3`, `s05-move-to-a-second-computer.4`<br>Action 5 and voice · `s05-move-to-a-second-computer.9` |
| C65 | R1 | 0:57 | Action 4 and voice · `s00-your-machine-on-the-schools-network.9`, `s00-your-machine-on-the-schools-network.10`, `s00-your-machine-on-the-schools-network.11` |
| C66 | R1 | 0:16 | Voice · `s00-your-machine-on-the-schools-network.5` |
| C78 | R3 | 3:07 | Action 6 and voice · `s02-check-the-machine.10`, `s02-check-the-machine.11` |
| C79 | R5<br>R5<br>R6<br>R6 | 3:50<br>4:10<br>5:08<br>5:22 | Action 1 and voice · `s04-take-the-work-out.0`, `s04-take-the-work-out.1`<br>Action 2 and voice · `s04-take-the-work-out.2`, `s04-take-the-work-out.3`<br>Action 3 and voice · `s05-move-to-a-second-computer.5`, `s05-move-to-a-second-computer.6`<br>Action 4 and voice · `s05-move-to-a-second-computer.7`, `s05-move-to-a-second-computer.8` |
| C80 | R7 | 6:17 | Voice · `s06-when-the-system-breaks.5` |
| C81 | R7<br>R7<br>R7<br>R7 | 5:45<br>6:01<br>6:17<br>6:34 | Action 1 and voice · `s06-when-the-system-breaks.0`, `s06-when-the-system-breaks.1`<br>Action 2 and voice · `s06-when-the-system-breaks.2`, `s06-when-the-system-breaks.3`<br>Action 3 and voice · `s06-when-the-system-breaks.4`, `s06-when-the-system-breaks.5`<br>Action 4 and voice · `s06-when-the-system-breaks.6` |
| C82 | R4<br>R4 | 3:20<br>3:34 | Action 1 and voice · `s03-stop-and-come-back.0`, `s03-stop-and-come-back.1`<br>Action 2 and voice · `s03-stop-and-come-back.2`, `s03-stop-and-come-back.3` |
| C83 | R4 | 3:34 | Voice · `s03-stop-and-come-back.3` |
| C86 | R3 | 2:25 | Action 2 and voice · `s02-check-the-machine.2`, `s02-check-the-machine.3` |
| C87 | R3 | 2:35 | Action 3 and voice · `s02-check-the-machine.4`, `s02-check-the-machine.5` |
| C89 | R3 | 2:56 | Voice · `s02-check-the-machine.9` |
| C90 | R3 | 2:56 | Voice · `s02-check-the-machine.9` |
| C91 | R3 | 2:56 | Voice · `s02-check-the-machine.9` |
| C93 | R8<br>R8 | 6:45<br>7:00 | Action 1 and voice · `s07-the-cloud-card-and-log-out.0`, `s07-the-cloud-card-and-log-out.1`<br>Action 2 and voice · `s07-the-cloud-card-and-log-out.2`, `s07-the-cloud-card-and-log-out.3` |
| C95 | R6<br>R6 | 4:53<br>5:22 | Action 2 and voice · `s05-move-to-a-second-computer.3`, `s05-move-to-a-second-computer.4`<br>Action 4 and voice · `s05-move-to-a-second-computer.7`, `s05-move-to-a-second-computer.8` |
| C96 | R2 | 1:25 | Action 1 and voice · `s01-the-desktop-and-the-keys.0`, `s01-the-desktop-and-the-keys.1` |
