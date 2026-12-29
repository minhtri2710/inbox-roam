# Decision cards

An agent asks several questions in one card. You answer in the conversation or in Pi's Inbox, and the agent gets one
compact message back:

```text
1a. Cache strategy: Stale-while-revalidate

2a,b. Routes to bypass: /cart, /checkout

3: No

Note: after Monday
```

## Answering

- One question is open at a time; answered ones collapse to their answer. The agent's picks are selected from the start.
- Questions are a choice, several choices, yes or no, a written answer, or a scale. Every choice has "Something else…"
  for your own words. Options can have a detail and a preview.
- You can send with questions left open, or only a note.
- An answer that is too long says so on the card, and by how much.
- After Send you have three seconds to undo. Leaving the page in that time sends the answer at once, and so does another tab
  or app, or locking the phone. If the browser is closed before the answer got out, the card stays open with your draft.
- A draft is kept on your device until it is sent.

Keys, once the focus is in the card (click it or tab into it):

| Key | Does |
| --- | --- |
| a letter or number | picks that option; on a scale, the step with that number |
| ↑ ↓ | previous or next question |
| Enter | next question; on the last one, send. On an option you reached with Tab: presses it, unless Space or a letter just picked something there |
| Shift+Enter | send now, without the three seconds |
| / | go to the note; there Enter sends, Shift+Enter starts a new line |
| Esc | leave a field, clear the open answer, or undo a send; u undoes one too |

## The queue

Pi's own Inbox is the queue: every open card you may answer, over all sessions, with its age. Decline there or on the
card dismisses it and tells the agent. What was answered or declined is under History.

## What the agent gets

`beowulf__inbox__tools__ask`, for several questions, or one whose options need a detail, a preview or a recommendation.
For one plain question it uses Pi's own `pi__things__workspace__ask`, and it withdraws a card with
`pi__things__workspace__withdraw`. A place's Settings, under Agent tools, switches the tool off.

## Good to know

- Anyone who is at least a Participant in the session can answer; the first answer settles the card.
- Only people answer. The message is signed by the person who did.
- An answer reaches the agent once, also when Pi restarts in between.
- Limits: 30 questions a card, 26 options a question, 10 steps a scale. A card expires after 30 days. An answer holds
  60,000 characters; a card whose questions and options would fill more than 45,000 of them is refused, so the rest is
  there for your own words.
- On a phone a card with long previews can be taller than the screen. The conversation stands at its end, so the open
  question's heading and first options can be above the view: scroll up to them. The card doesn't scroll there by itself,
  because the conversation would then stop following what comes below.
- Pi's Inbox gives plugins no way to add keys that move between cards, to put the oldest first, or to highlight a long
  wait.

## Develop

```sh
npm install --ignore-scripts
# types and tests come from Pi Roam's own package: this links the one installed with npm on this machine
node link.mjs
npm run check && npm test
```

The page tests need Chrome or Chromium; `CHROMIUM_BIN` names one they do not find by themselves.
