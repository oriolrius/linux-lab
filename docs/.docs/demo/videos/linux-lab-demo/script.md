<!--
SPDX-License-Identifier: GPL-2.0-or-later
Copyright (C) 2026 Oriol Rius

Made from script.json by tools/screenplay.mjs. Change script.json, not this file.
-->

# Linux Lab: Lena serves her first page

Three voices: **NARRATOR** (product guide, 317 words), **DANIEL** (workshop instructor, 102 words), **LENA** (workshop student, 239 words). 658 words in all.

## 0. Linux Lab (slide)

_The title card, without a voice._

> **Linux Lab**
>
> A real Linux machine for every student, in a browser tab

## 1. The first hour (slide)

_Show what the first hour of a usual lab goes to._

> **The first hour of a lab**
> - Install a virtual machine on each laptop
> - Repair the laptops that cannot run it
> - Start the exercise late

**NARRATOR:** A workshop on containers can start with an hour spent setting up laptops.

## 2. One address, one task (slide)

_Hold the workshop task under the heading._

> **Today's task**
>
> Serve your own Hello world page with nginx in a Docker container, on port 8080 of your machine.
>
> _Each student needs a current browser. Nothing more._

**NARRATOR:** Daniel gives his class one address and the task on this slide.

**NARRATOR:** Each student needs only a current browser. There is no installer, virtual machine to set up, or cloud machine to rent.

## 3. Join the workshop (the student's screen)

_Show the sign-in plate while Lena says the first line, then the welcome form. Hold on the recording notice. After Start, hold on the boot screen while the narrator speaks, then follow her to a new terminal tab._

1. **LENA** Open the lab address and sign in with the school account. A plate stands in for the school's own sign-in page while Lena speaks.

   _On screen: The welcome form shows Lena's name, the workshop choices and the recording notice._

   **LENA:** I open the address Daniel gave us and sign in with my school account.

   **LENA:** That's my name. I can see what the lab records before I start.

2. **LENA** Choose the Containers workshop and press Start.

   _On screen: The boot screen lists the steps of the machine, and the Debian prompt is ready._

   **NARRATOR:** In a few seconds, Lena has a terminal on her own Debian desktop.

   **NARRATOR:** A real Linux kernel runs here, inside the browser tab on her device.

3. **LENA** Open a new terminal tab.

   _On screen: A clean Debian prompt in a second tab of the Terminal window._

   **LENA:** I'll open a new terminal tab for today's exercise.

## 4. Write the page (the student's screen)

_Keep the terminal and its folder prompt in view as Lena writes the page._

1. **LENA** Create and enter the project folder.

   ```
   mkdir hello && cd hello
   ```

   _On screen: The prompt shows the hello folder._

   **LENA:** I'll keep my page in a folder of its own.

2. **LENA** Write the page.

   ```
   echo '<h1>Hello, world!</h1>' > index.html
   ```

   _On screen: The prompt returns after Lena writes the heading to index.html._

   **LENA:** One heading is enough. If I get those words back, I know the server found my file.

3. **LENA** Read the file back.

   ```
   cat index.html
   ```

   _On screen: The terminal prints the heading._

   **NARRATOR:** In the first minute, Lena has already used the terminal to write her page.

   **NARRATOR:** Debian gives her apt to install packages and sudo to run commands as the administrator.

   **NARRATOR:** These are the tools she can use later on a Linux server.

## 5. Start the container (the student's screen)

_Show Docker starting and fetching the image, then hold on the container ID. Shorten the wait only if it is longer than the voices, and label it._

1. **LENA** Start the container.

   ```
   docker run -d --name hello -v "$PWD":/usr/share/nginx/html:ro nginx:alpine
   ```

   _On screen: Docker starts on first use and begins to download the image._

   **LENA:** I'll run nginx in a container and give it my folder to read.

   **NARRATOR:** Docker is already in the system image that the school gives each student.

2. **LENA** Wait for the image download; shorten the wait in the recording only when it is longer than the voices. _(The recording shortens this wait.)_

   _On screen: The download finishes and Docker prints the container ID._

   **LENA:** The first command starts Docker too. I'll wait for the image to finish downloading.

   **NARRATOR:** The school's server sends the lab page and system image. Lena's own device does the computing.

   **NARRATOR:** That keeps the school server small. Its cost does not grow with the hours students spend on the lab.

## 6. Test the connection (the student's screen)

_Keep the failed connection above the container list so both fit on screen._

1. **LENA** Request the page from the terminal.

   ```
   curl localhost:8080
   ```

   _On screen: The connection to localhost on port 8080 fails._

   **LENA:** I'll try the port Daniel gave us before I open the page in a browser.

   **LENA:** No connection. Let me check whether the container is still running.

2. **LENA** List the running containers.

   ```
   docker ps
   ```

   _On screen: The hello row shows Up and the PORTS column shows only 80/tcp._

   **LENA:** It's up. I have a running container, but nothing answers on my machine.

   **LENA:** Daniel, could you look at this with me?

## 7. Find Lena’s terminal (the instructor's screen)

_Show the live overview, then open Lena’s terminal. Frame the failed request and the PORTS column together._

1. **DANIEL** Open the live overview.

   _On screen: The online students appear with controls to watch each terminal._

   **DANIEL:** Here's my class. I can open any student's terminal from this list.

2. **DANIEL** Open Lena's live terminal.

   _On screen: Her failed request and the running container are visible; hold on the PORTS column._

   **NARRATOR:** Daniel sees what Lena sees, down to each character she types.

   **NARRATOR:** He can help from his desk without asking Lena to share her screen.

   **DANIEL:** I see your request and the container just below it. Let's look at that ports column together.

## 8. Check the ports (both screens)

_Start on Daniel’s screen for Take control, cut to Lena’s screen for the notice, then keep Lena’s terminal above Daniel’s view while his keys appear on both. End on Lena’s screen for the second notice._

1. **DANIEL** Click Take control.

   _On screen: Lena sees the notice on her desktop._

   **DANIEL:** I’ll type one check. Watch the line just below your command.

   **LENA:** Okay. I can see the notice on my side.

2. **DANIEL** Introduce the check in Lena's terminal.

   ```
   # Daniel here. Look at the ports of your container:
   ```

   _On screen: His comment appears on both screens as he types._

   **DANIEL:** That row gives us the port inside the container.

3. **DANIEL** Check the published ports.

   ```
   docker port hello
   ```

   _On screen: The prompt returns with no output._

   **DANIEL:** What does Docker list for the port on your machine?

   **LENA:** Nothing. I gave the container my folder, but I never published a port.

4. **DANIEL** Type the port hint.

   ```
   # Nothing is published. Add -p 8080:80 to your docker run.
   ```

   _On screen: Lena sees the hint appear in her terminal._

   **DANIEL:** Right. Put your machine's port first and the container's port second.

5. **DANIEL** Release control.

   _On screen: A second notice tells Lena that Daniel has let go._

   **DANIEL:** Over to you, Lena.

## 9. Publish the port (the student's screen)

_Follow Lena as she replaces the container and repeats her test. Hold on the returned HTML._

1. **LENA** Remove the first container.

   ```
   docker rm -f hello
   ```

   _On screen: Docker prints hello._

   **LENA:** I'll remove this container. My page is still in the folder I made.

2. **LENA** Start the replacement with the port mapping.

   ```
   docker run -d --name hello -p 8080:80 -v "$PWD":/usr/share/nginx/html:ro nginx:alpine
   ```

   _On screen: Docker prints the new container ID._

   **LENA:** Same folder, same image. This time my machine sends requests on port 8080 to port 80 inside the container.

3. **LENA** Repeat the original request.

   ```
   curl localhost:8080
   ```

   _On screen: The terminal prints <h1>Hello, world!</h1>._

   **LENA:** I'll try the same request again so the port mapping is the only change.

   **LENA:** There's the heading I wrote, with the tags on either side.

## 10. Open the page (the student's screen)

_Follow Lena to the Ports list in the top bar and to the Browser window of the lab desktop. Hold on the heading of her page._

1. **LENA** Open the Ports list in the top bar of the lab.

   _On screen: The list shows port 8080 of her machine._

   **LENA:** Now I'd like to see what someone reading the page would see.

2. **LENA** Press Open for port 8080.

   _On screen: The Browser window of the lab desktop shows the heading “Hello, world!”_

   **LENA:** Hello, world! That's my page, running right here on my machine.

   **NARRATOR:** Lena can leave her files here. Her browser keeps the disk on this device for her next session.

## 11. Replay the session (the instructor's screen)

_After class: Lena has closed her terminal. Open her page in the backoffice, play the recording of her terminal and move along it to the port check._

1. **DANIEL** Open Lena's student page after class.

   _On screen: Her terminal sessions appear under the Containers workshop, with a recording._

   **NARRATOR:** After class, Daniel can go back to the work each student did in this workshop.

2. **DANIEL** Play the recording of her terminal and move along it.

   _On screen: The player repeats the failed request, the port check and Lena's successful request._

   **NARRATOR:** The lab records each terminal session as text and keeps the timing.

   **DANIEL:** I can see where Lena checked the container and what she changed after my hint.

   **DANIEL:** That gives us a place to start when we discuss ports next time.

## 12. What the class gets (slide)

_Show the three points together._

> **What the class gets**
> - Practice from the first minute
> - Help in the student's terminal
> - Work to review later
>
> _Made for learning tasks, not for heavy computing._

**NARRATOR:** Everyone starts with the same tools, and each student has a machine of their own.

**NARRATOR:** The instructor sees where a student gets stuck and helps with that step.

**NARRATOR:** One limit to know: heavy computing runs more slowly here than on a native machine.

## 13. Try one workshop (slide)

_Hold the two guide titles for the closing lines._

> **Try one workshop**
> - Your first lab
> - Plan a pilot

**NARRATOR:** Start with “Your first lab” on the documentation site and follow it as a student.

**NARRATOR:** Then read “Plan a pilot” and choose one workshop you already teach.

**NARRATOR:** Try it with one class and measure how long it takes everyone to type their first command.
