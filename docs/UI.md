# UI checklist

<!-- Exercise 4 hands this in. Tick an item only when you have checked it, and replace
     the "how I checked" line with what you actually did. An unticked box is not a
     failure: it is a gap you then write into READINESS.md. A ticked box you cannot
     demonstrate at the defence is worse than an unticked one. -->

"Modern" is not a style. It is a short list of things a user notices when they are
missing: the screen tells you what is happening, you can get through it with a keyboard,
the text is readable, and nothing jumps around while it loads.

## Layout and typography

- [x] **One spacing scale and one type scale.** Sizes come from a small set of design tokens, not from numbers typed where they were needed.
  - how I checked: Inspected the shared spacing and typography tokens in `public/styles.css`. The stylesheet uses CSS variables for spacing, font sizes, colors and border radius.
- [x] **Responsive at 380, 768 and 1280 pixels wide.** No horizontal scrollbar, no text running under another element.
  - how I checked: Tested the live login, study groups and group details pages at all three widths using browser DevTools responsive mode. No horizontal scrolling or overlapping content was observed.
- [x] **Nothing jumps while the page loads.** Images and cards reserve their space before their content arrives.
  - how I checked: Reloaded the groups and group details pages under network throttling. Observed the reserved placeholder space and stable layout during loading.

## The four states, on every screen

A screen that only handles "it worked" is a screen that lies to the user on the day it matters.

- [ ] **Loading.** Something tells the user the app is working, within about 100 ms.
  - how I checked: Enabled network throttling and searched for CS201. Loading text and skeleton cards appeared while the request was pending. The exact indicator appearance time and every screen's loading state were not measured.
- [ ] **Empty.** The screen says what this list is for and what to do next, instead of showing nothing.
  - how I checked: Searched for XX999 and received HTTP 200 with the message "No study groups found for this course". Empty states were not exhaustively verified on every screen.
- [ ] **Error.** A sentence a person can read. Never a raw JSON body, never a stack trace, never just "Error".
  - how I checked: Enabled Offline mode and submitted a course search. The page displayed a readable connection error and a Try again button. Restoring the connection allowed the request to succeed. Login and model failure messages were also checked, but not every possible screen error.
- [ ] **Success.** The user can see that what they did took effect, without reloading the page to find out.
  - how I checked: Searched for CS201 and observed the matching study group. Membership changes and session scheduling also updated the interface. Success states were not exhaustively verified on every screen.

All four states were demonstrated together on the live study groups screen. The remaining limitation is complete state verification across every screen.

## Keyboard and accessibility

- [x] **The main flow works with the keyboard alone.** Sign in, do the core action, sign out, without touching the mouse.
  - how I checked: Used keyboard navigation to sign in, search for a course, open a study group and sign out.
- [x] **The focused element is visible.** A `:focus-visible` outline that is not switched off.
  - how I checked: Observed the visible orange focus outline during keyboard navigation. Confirmed the `:focus-visible` rule and outline offset in `public/styles.css`.
- [x] **Text contrast is at least 4.5:1.** Name the tool you measured with.
  - how I checked: Used browser DevTools to inspect text and background contrast. The checked combinations passed the minimum requirement. Individual measured ratios were not recorded.
- [x] **Every input has a label** a screen reader reads, not just placeholder text.
  - how I checked: Inspected all four HTML views and confirmed that user-facing inputs and textareas have associated labels through matching `for` and `id` attributes.
- [x] **The page has a correct `<title>` and `lang`.**
  - how I checked: Inspected `login.html`, `groups.html`, `group.html` and `google-link.html`. All four have descriptive page titles and `lang="en"`.
- [x] **Touch targets are at least 44 pixels.**
  - how I checked: Inspected the main interactive controls using browser DevTools and confirmed the corresponding 44px minimum-height rules in the stylesheet.

## The model feature

- [x] **It shows that it is thinking.** A model call is slow and a free service may have been asleep; a frozen button is the worst possible answer.
  - how I checked: Requested a suggested session plan under network throttling. The button changed to "Suggesting…" and displayed the message "Asking for a suggestion. This can take a few seconds."
- [x] **It shows when it failed,** and the rest of the screen still works.
  - how I checked: Enabled Offline mode in browser DevTools and requested a suggestion. A readable error message appeared and manual plan entry remained available. Restored the network afterward. This simulated a browser network failure, not an actual Gemini provider outage. The missing-key fallback was also verified during Exercise 3.
- [x] **The user can tell the model's suggestion from a fact.** It is labelled as a suggestion, not presented as data the app knows.
  - how I checked: Requested a live Gemini suggestion and observed the message "Suggested plan added below. Edit it as you like before saving." The generated plan remained editable and was not automatically saved.

## Decisions

- [x] **Dark mode, or a written decision not to have one.**
  - what I decided and why: No dark mode for this release. I prioritized a consistent light theme, readable contrast and reliable interaction states rather than maintaining two separate themes.

## Evidence

<!-- Screenshots of at least the four states of one screen, and of the model feature
     thinking and failing. A link to them is enough; they do not have to be in the repo. -->

### Four states of the study groups screen

#### Loading

![Loading state](ui/loading.png)

#### Success

![Success state](ui/success.png)

#### Empty

![Empty state](ui/empty.png)

#### Error

![Error state](ui/error.png)

### Network error recovery

![Successful retry after restoring the network](ui/retry.png)

### Request waterfall

![Request waterfall](ui/waterfall.png)

The measured page load finished in 353 ms, with 6.4 kB transferred. This was an individual measurement with caching disabled and no network throttling.

### Model feature

#### Thinking

![Model generating a suggestion](ui/model-thinking.png)

#### Failure

![Model network failure and manual plan fallback](ui/model-failure.png)

#### Successful suggestion

![Successful editable model suggestion](ui/model-success.png)

### Deployment (Render, commit 761d78e)

#### Deploy live

![Render deploy live for 761d78e](ui/render-deploys-761d78e-live.png)

#### Deploy events

![Render events for 761d78e](ui/render-events-761d78e.png)

#### Application logs

![Render logs showing the service live](ui/render-logs-service-live.png)

#### Cold start on the free instance

![Cold-start stopwatch measurement](ui/render-cold-start-stopwatch.png)

### CI

#### Passing runs

![CI passing on 7c70ab7](ui/ci-7c70ab7-pass.png)

![CI passing on 430131f](ui/ci-430131f-pass.png)

![CI passing on 761d78e](ui/ci-761d78e-pass.png)

#### Gates failing on purpose

![Coverage gate failing on 8b2dc54](ui/ci-8b2dc54-coverage-gate-fail.png)

![Deployment gate failing on 6ed6413](ui/ci-6ed6413-deployment-gate-fail.png)

#### Test run with failures

![Earlier test run with 9 failing tests](ui/tests-9-failing.png)

The failing test and CI screenshots document earlier verification and deliberate failure exercises, not the final state of the application.
