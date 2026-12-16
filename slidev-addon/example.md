---
title: Linux Lab polls
addons:
  - slidev-addon-linux-lab
linuxLab:
  group: DevOps
---

# Linux Lab polls

The screen button of the navigation bar opens the **Linux Lab** panel: the group, and the slides in the students' labs.

---

# One answer

<LabPoll question="Which component notices a deleted pod?" :answers="['The API server', 'The ReplicaSet controller', 'The kubelet']" :correctAnswer="1" displayResults="quiz" />

---

# Several answers

<LabPoll question="Which of these have you used?" :answers="['Git', 'A terminal', 'Docker']" multiple displayResults="poll" />

---

# Answers with markdown

<LabPoll question="Which command shows the running containers?">

`docker ps`

**docker** `images`

```sh
docker run --rm hello-world
```

</LabPoll>
