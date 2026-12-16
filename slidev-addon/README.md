# slidev-addon-linux-lab

Live polls and a live broadcast of the slides, from a [Slidev](https://github.com/slidevjs/slidev) deck to the
students' Linux Lab. You launch a poll on a slide; the **Web** window opens in the lab of each student of your group, with the
question; the slide shows the answers as they arrive. The answers are anonymous: you see how
many students got the poll and how many answered, not who or what each one answered.

The deck talks to the lab's backoffice, so the results are there too (page **Polls**).

You can also broadcast the deck: the slides open in the lab of each student of the group and follow
your slide and click. The students get the slides, not a video, and they cannot move them.

## Install

You need Slidev 52 or later, Node 20.12 or later, and a Linux Lab with the decks' token
(`DECK_TOKEN_FILE`, see [deploy/README.md](https://github.com/oriolrius/linux-lab/blob/main/deploy/README.md#the-backoffice), Polls).

```sh
pnpm add slidev-addon-linux-lab    # or: npm i slidev-addon-linux-lab
```

In the headmatter of the deck:

```yaml
addons:
  - slidev-addon-linux-lab
linuxLab:
  group: DevOps   # optional: the group to start with
```

In `.env.local` beside the deck (keep it out of git), or in the environment:

```sh
LINUXLAB_URL=https://backoffice.lab.example.com
LINUXLAB_TOKEN=the-decks-token
```

The token stays in the Slidev server. No browser gets it, and it is not in a built deck.

## Use

1. In the backoffice, **Students** → **Import**: paste the class list or choose its CSV file, and make a group with it.
2. Start the deck. The terminal prints a **control link**. Open it once in the browser that
   presents: only that browser (or one on the same computer) can launch and close polls.
3. Choose the group in the **Linux Lab** panel of the navigation bar, on any poll, or on a slide
   with `<LabGroup />`. The choice is for the slides and all the polls of the deck, and it stays
   when the server starts again.
4. Click **Launch poll**. Click **Close poll** to stop the answers; a question with a
   `correctAnswer` then shows it, on the slide and to each student.

```md
<LabPoll question="Which component notices a deleted pod?"
  :answers="['The API server', 'The ReplicaSet controller', 'The kubelet']" :correctAnswer="1" />

<LabPoll question="Which of these have you used?" :answers="['Git', 'Docker']" multiple />

<LabPoll question="Which command shows the running containers?">

`docker ps`

`docker images`

</LabPoll>
```

| Prop | |
| --- | --- |
| `question` | the question, plain text |
| `answers` | the answers, plain text; without it, each paragraph, block or list item of the slot is one, with its markdown |
| `multiple` | more than one answer |
| `correctAnswer` | the index of the correct answer (from 0), or an array of them |
| `id` | finds the poll after a reload; the question by default, so two polls with the same question need one |

### Show the slides in the lab

The deck needs nothing for it. In the instructor's browser, Slidev's navigation bar (bottom left;
in the presenter view, below the slide) has one more button, a screen: it opens the **Linux Lab**
panel, with the group and **Show slides**. `<LabBroadcast />` on a slide shows the same controls.
The Slidev server then:

1. builds the deck (`slidev build --without-notes --router-mode memory`: no speaker notes, and a
   URL that does not move), in a few seconds;
2. uploads the build to Linux Lab, which gives it to the students of the group only;
3. puts it live: the slides open in the **Web** window of each student who has the lab open, on
   your slide. A student who opens the lab later gets them then.

Then each slide and each click of yours, in the slide show or in the presenter view, goes to the
students. Their keys, swipes and the navigation bar do nothing: the deck goes back to your slide.
A **LIVE** badge with the number of students who watch shows on your slides, and on the panel's
button; the backoffice page **Class** → **Now** lists them, and the students of the group who
do not watch, with a preview of the slide that they see and the deck's outline. **Update (new build)** sends your edits (a new build); **Stop** closes the slides
in the labs. The broadcast stays when the Slidev server or the backoffice starts again.

A poll that you launch while the slides show is answered on its slide, in the students' labs:
they choose, click **Send**, and see the correct answer when you close it. A lab with an older
build (addon 0.2) opens the poll over the slides instead.

[example.md](https://github.com/oriolrius/linux-lab/blob/main/slidev-addon/example.md) has one slide of each type.

### From slidev-component-poll

The props are the same: change `<Poll` to `<LabPoll` and add the addon. `displayResults`,
`showResults`, `controlled`, `editable`, `publicQuiz` and the other props are accepted and
change nothing. The two can be in one deck.

## Good to know

- A poll goes to the students of the group who have Linux Lab open. One who opens it while the
  poll is open gets it then, and counts from then.
- A deck has one open poll: a launch closes the one before.
- A student answers once and cannot change the answer.
- With very few answers, the totals can tell who answered what: one answer is one student.
- A built deck or a PDF shows the question and the answers only: the polls need `slidev` running.
- The broadcast sends the deck's build: what `slidev build` cannot do (a server-side feature, a
  file outside the deck) does not work in the students' copy. The build runs in the lab's
  origin, as code that you wrote.
- Everyone who can open the deck sees the totals. Who controls: the browser with the control
  link, and one on `localhost`. A plain TCP forward to the server's port looks like
  `localhost`: do not publish the port that way.
- The chosen group and the link's key are in `node_modules/.cache/slidev-addon-linux-lab/`.
  Delete the folder for a new link.

## Develop

`node --test test/*.test.ts` tests the server part.

A release: set the version in `package.json`, commit, and push the tag
`slidev-addon-v<version>`. The workflow `.github/workflows/slidev-addon.yml` tests it and
publishes it to npm with trusted publishing: no npm token, and npm adds the provenance. The other end is
[`backoffice/polls.go`](https://github.com/oriolrius/linux-lab/blob/main/backoffice/polls.go),
[`backoffice/slides.go`](https://github.com/oriolrius/linux-lab/blob/main/backoffice/slides.go),
[`web/src/components/Poll.tsx`](https://github.com/oriolrius/linux-lab/blob/main/web/src/components/Poll.tsx) and
[`web/src/components/Slides.tsx`](https://github.com/oriolrius/linux-lab/blob/main/web/src/components/Slides.tsx).

MIT. A project of [Oriol Rius](https://oriolrius.me).
