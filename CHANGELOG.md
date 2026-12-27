# Changelog

## [Unreleased]

### Fixed

- An answer is no longer lost when the card still reads as open at the moment it settles: it is read again.
- A Decline that did not go through says so on the card.
- Nothing is sent from a card while its Decline is on its way.
- Going to the note right after picking an option no longer moves the focus out of it.
- Letters pick options with Caps Lock on too, and u takes a sent answer back.
- On touch screens the card's buttons and fields are at least 44 px high.
- The README says that Enter in the note sends.
- Enter on an option reached with Tab presses it, instead of going on or sending without it. After a click,
  Space or a letter it still goes on.
- `link.mjs` fails when Pi Roam is not installed, instead of leaving links to nothing.

## [0.1.0]

- First version: decision cards with choices, several choices, yes or no, written answers and scales, answered in the
  conversation or in Pi's Inbox.
