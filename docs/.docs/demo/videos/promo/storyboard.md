<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!-- Copyright (C) 2026 Oriol Rius -->

# Linux Lab — A machine for every student

96 seconds at 30 fps. 215 spoken words, or 2.24 words per second. Use one calm narrator. Use the desktop shot at 14.97 seconds for the poster.

## Frame and sound

12 columns of 122 px with 24 px gutters. Outer margins 96 px.

x96 y96 w1728 h744. Center each crop inside the stage unless the shot specifies columns. Preserve aspect ratio. Limit scale to 2×. Reserve 200 px below the assistant band for its diagram.

Clip to a browser card with 20 px corners, 2 px white outline and a 24 px navy shadow at 35% over a pale blue backing offset by 6 px. Add a 32 px navy tab rail above the footage. Fit rail and footage together inside the stage. Keep all source pixels inside the mask.

Persistent navy rail. White Ubuntu Medium 68 px. Left x96, baseline y970. Set on one line. Show at full opacity on the first and last frame of every scene.

Ubuntu Bold 100 px wordmark, Ubuntu Medium 60 px tagline, 48 px diagram labels, 36 px URL. VictorMono 48 px for authored terminal text. Draw diagram strokes at 4 px.

Use navy #151652, orange #FF6600, white #FFFFFF and pale blue #DCE7F5.

Render SVG and CSS transforms from frame index / 30. Play clips at 1×. Source out is exclusive. Hold the last displayed frame for any remaining time unless the shot calls for a graphic.

Hard cut picture and caption on the same frame. Hold text still. Use an orange terminal cursor at the start of each diagram line and beside the final wordmark.

Draw connectors over 12 frames. Translate icons at most 96 px over 15 frames with cubic-bezier(0.2,0.8,0.2,1). Use opacity over 6 frames for labels. Keep diagram nodes fixed.

84 BPM. Warm muted synth pulse, soft bass and brushed percussion. Enter quietly under the boot. Thin to one pulse at the failed request. Resolve when the page opens. Add brushes at the assistant, lift the bass under the school diagram, then let one chord decay through the end card. Keep speech clear. Mute all source audio and omit source subtitles.

## Shooting script

### 0–4 s · Start Linux in a browser tab

**Voice** — In Linux Lab, each student starts with one tab.

**Picture** — Open directly on the welcome form. Play through Start to the boot log. Hold the last frame.

**Clip A1** — `docs/.docs/public/media/linux-lab-demo.mp4`, 36.0–39.0 s, crop (x, y, w, h) = (0, 130, 1920, 878). Welcome form gives way to the boot terminal.

**Claim sources** — docs/0.product/0.index.md:24.

### 4–9 s · Debian runs on the student’s device

**Voice** — That tab boots a real Linux kernel on the student’s device.

**Picture** — Cut closer on the same terminal. Underline the Debian welcome line directly below the Debian text, from its first to last letter. Hold the prompt.

**Clip A2** — `docs/.docs/public/media/linux-lab-demo.mp4`, 39.0–42.0 s, crop (x, y, w, h) = (0, 390, 960, 540). Debian 13 welcome and shell prompt.

**Claim sources** — docs/0.product/0.index.md:24,28–29.

### 9–15 s · Edit, browse and run Docker

**Voice** — On one desktop, a student edits a page, runs Docker and checks the result.

**Picture** — Show the three windows together. Keep the editor and terminal visible beside the browser. Use the last frame as the hero poster with its caption.

**Clip B** — `docs/.docs/public/media/console-tour-1.mp4`, 246.0–252.0 s, crop (x, y, w, h) = (0, 130, 1560, 878). Page, editor and terminal share one desktop.

**Claim sources** — docs/0.product/6.features.md:17,23–28,41.

### 15–19 s · Choose apps from the catalogue

**Voice** — The launcher puts the course apps within reach.

**Picture** — Cut inside the launcher. Let the Desktop group open. Hold its app icons.

**Clip C** — `docs/.docs/public/media/console-tour-1.mp4`, 78.0–81.0 s, crop (x, y, w, h) = (440, 270, 1040, 585). Launcher groups open onto individual apps.

**Claim sources** — docs/0.product/6.features.md:28,112.

### 19–24 s · Find a student in the live class

**Voice** — Lena’s container runs, but her page won’t open. Daniel finds her row.

**Picture** — Cut to the live class table. Underline Lena’s name in row two as Daniel reaches her Console button. Hold the table.

**Clip D** — `docs/.docs/public/media/linux-lab-demo.mp4`, 132.0–135.0 s, crop (x, y, w, h) = (60, 130, 1560, 878). Real overview with one row per student and Console buttons.

**Claim sources** — docs/0.product/1.demo.md:24–26, docs/0.product/6.features.md:63.

### 24–29 s · See the problem in her terminal

**Voice** — From his desk, her instructor sees the request that failed.

**Picture** — Cut to the real terminal modal. Trace an orange ring around Take control in the top right. Preserve the recorded curl output exactly.

**Clip E** — `docs/.docs/public/media/linux-lab-demo.mp4`, 137.0–141.0 s, crop (x, y, w, h) = (60, 180, 1800, 780). Failed request and Take control in the same modal.

**Claim sources** — docs/0.product/1.demo.md:25–27, docs/0.product/6.features.md:64.

### 29–35 s · Lena sees who takes control

**Voice** — Daniel takes control and checks the port. Both keyboards work in the same shell.

**Picture** — Play the student view. Hold the final frame. Add an orange underline beneath the complete notice naming daniel.reyes.

**Clip F** — `docs/.docs/public/media/linux-lab-demo.mp4`, 158.7–161.7 s, crop (x, y, w, h) = (640, 130, 1280, 720). Student-side notice names the instructor who took control.

**Claim sources** — docs/0.product/1.demo.md:27,75–79, docs/0.product/6.features.md:49,70–72.

### 35–39 s · Lena opens her own page

**Voice** — Lena publishes the port herself. There’s her page.

**Picture** — Cut directly to the lab Browser. Hold the original heading and address. End Lena’s story here.

**Clip G** — `docs/.docs/public/media/linux-lab-demo.mp4`, 218.0–221.0 s, crop (x, y, w, h) = (936, 244, 960, 540). Hello, world! at localhost:8080.

**Claim sources** — docs/0.product/1.demo.md:28–29,87–102.

### 39–46 s · AI help through the school’s gateway

**Voice** — Each student’s AI assistant explains commands in the terminal. Its requests go through the school’s gateway.

**Picture** — Play the wide band across the top of the stage. Below it draw Assistant → AI gateway. Enclose the gateway inside a box marked School.

**Clip H** — `docs/.docs/public/media/console-tour-1.mp4`, 338.0–345.0 s, crop (x, y, w, h) = (0, 256, 1920, 540). A terminal question gives way to the assistant’s explanation.

**Claim sources** — docs/0.product/6.features.md:50,88,91,105.

### 46–51 s · Track AI usage by student

**Voice** — Each student has a separate key. The school sees each student’s usage.

**Picture** — Center the usage table. Draw one underline under Requests, Tokens and Cost on the held last frame.

**Clip I** — `docs/.docs/public/media/backoffice-tour-2.mp4`, 68.0–72.0 s, crop (x, y, w, h) = (100, 410, 800, 450). Individual usage rows through the Cost column.

**Claim sources** — docs/0.product/6.features.md:88–89.

### 51–59 s · Replay recordings from school storage

**Voice** — With recordings on, instructors replay terminal sessions after class. The school keeps those recordings in its own storage.

**Picture** — Place the player in the left eight columns. Keep its time bar visible. In the right four, draw a file moving into a box marked School storage.

**Clip J** — `docs/.docs/public/media/backoffice-tour-1.mp4`, 296.0–304.0 s, crop (x, y, w, h) = (60, 130, 1560, 878). A recorded terminal replays timed text above a moving time bar.

**Claim sources** — docs/0.product/6.features.md:77–79,105.

### 59–66 s · A private network for the class

**Voice** — On the school’s private network, instructors reach each machine by name. Students cannot reach one another.

**Picture** — First four seconds: draw Instructor above two student nodes. Connect each student only to Instructor. At four seconds replace the diagram with the field guide on the instructor’s screen.

**Clip K** — `docs/.docs/public/media/console-tour-2.mp4`, 63.0–66.0 s, crop (x, y, w, h) = (0, 130, 960, 540). The instructor reads Lena’s site. The diagram and narration supply the access policy.

**Claim sources** — docs/0.product/5.console-tour-2.md:20, docs/0.product/6.features.md:83–84.

### 66–74 s · Suspend, resume and export the disk

**Voice** — Students suspend their work and resume in the same browser. They can also save their disk to a file.

**Picture** — First four seconds: center the suspend card. Then replace it with a laptop at left and a file at right. Move a disk icon along an arrow marked Export disk.

**Clip L** — `docs/.docs/public/media/console-tour-2.mp4`, 213.0–217.0 s, crop (x, y, w, h) = (762, 386, 396, 276). The suspend card reports saved state and offers Resume. The vector shows disk export.

**Claim sources** — docs/0.product/6.features.md:33,35–36.

### 74–80 s · See the cloud sandbox budget

**Voice** — The cloud sandbox shows students their remaining time and how much they’ve spent.

**Picture** — Center the card. Place Simulated account in 48 px Ubuntu beside it from the first frame through the hold. Let the budget appear.

**Clip M** — `docs/.docs/public/media/console-tour-2.mp4`, 418.0–422.0 s, crop (x, y, w, h) = (0, 190, 520, 640). The sample cloud account changes from empty to active and displays time and spending.

**Claim sources** — docs/0.product/6.features.md:95–98.

### 80–90 s · Self-hosted. No machine to rent.

**Voice** — Your school hosts the service and chooses the modules. Each lab uses the student’s processor, so there’s no student machine to rent.

**Picture** — Place School across columns 1–6 with Page, Proxy and Class services inside. Put Recordings, Desktop recordings and AI gateway underneath as labeled service options. In columns 8–12 put Linux inside each of three device outlines. Light the processor on each device once.

**Claim sources** — docs/0.product/6.features.md:9,63–65,104–105, docs/0.product/7.benefits.md:74, docs/0.product/14.pitch.md:39.

### 90–96 s · Try one workshop

**Voice** — Start with a workshop you already teach. Give each student a Linux tab.

**Picture** — Center the Linux Lab wordmark at y=340. Set the tagline on two lines at y=475 and 550, breaking after student,. Place the small URL at y=685. Keep the invitation in the caption rail. Hold until the cut to navy.

**End card copy** — Linux Lab · A real Linux machine for every student, in a browser tab · linuxlab.oriolrius.me

**Claim sources** — docs/0.product/14.pitch.md:15,31, docs/0.product/1.demo.md:32, docs/.docs/static/github/README.md:5.

## Footage checks

The first, middle and last included frame of each crop were extracted with ffmpeg at source resolution. The out point excludes the frame at that timestamp. Use exact pixel crops, including the 585 px height of C. Keep these crops fixed through cuts and holds. The outer browser and footer stay outside every crop. H excludes the assistant status line. I ends at Cost. K shows the served page. L stays inside the suspend card. M displays the simulation label for its full screen time. Omit network tables, ping terminals and credential panels.

## Answer to Fable

- Open on the real Start action. The boot and the close view of Debian answer the first question before the instructor story begins.
- Give catalogue, usage, disk and sandbox their own caption beats. A muted viewer has time to read each one. The field guide and the recording are separate tour examples, outside Lena’s port story.
- Keep the real control notice and the student’s finished page. Leave the port diagram to the longer demo. Use a labeled network diagram before K so the editor never needs to invent a browser address.
- Keep the usage crop within 2×. Use the tighter suspend crop to remove the sliver of terminal behind the card.
- Place the pilot invitation in the caption rail and the public address on the end card for YouTube. Keep the interface buttons on the home page. The teaching invitation sets the scope.
