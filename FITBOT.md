# CLUBFIT Bot and Scan Meal: how they work

## CLUBFIT Bot (member chat)

`POST /api/member-portal/chat` runs every message through this pipeline, cheapest first:

1. **Guard** (`services/fitbot/guard.js`): local, free, no LLM.
   - Emergencies (chest pain, fainting, "dark brown urine after a workout") get a "call 112" reply.
   - Distress / self-harm gets a caring reply with a helpline (`FITBOT_CRISIS_LINE`).
   - Steroid/SARM dosing and crash-diet / eating-disorder requests are declined with a referral.
   - Prompt-injection attempts and anything not about fitness are refused.
   - Diet is tolerated: general nutrition is answered; personalised meal plans and medical diets are redirected to the trainer / dietitian / doctor. After 3 diet questions in a conversation the LLM is no longer used for diet, and a "ask your trainer or a dietitian" nudge is added.
2. **Calculators** (`calculators.js`): BMI, maintenance calories, protein target, 1RM, heart-rate zones, and multi-food calories ("2 rotis and dal"). Only answers when the message contains the numbers.
3. **Member data**: "what's my workout plan / diet plan / who is my trainer".
4. **Knowledge base** (`matcher.js` + `knowledge/`): 2,000+ answers. Only a confident match is used.
5. **LLM** (`llm.js`, `AI_PROVIDER`): only when the above can't answer an in-scope question, within `FITBOT_DAILY_LLM_LIMIT` calls per member per day. The prompt (`prompt.js`) repeats the scope and safety rules, and the model replies `[[OFF_TOPIC]]` for anything out of scope.

Every injury/health answer, from the KB or the LLM, ends with an "I'm an AI, not a doctor" footer that names the right kind of specialist (`specialists.js`).

### Editing the knowledge base
Files in `services/fitbot/knowledge/` are plain text that `build.js` expands into entries:

| File | Format | Becomes |
|---|---|---|
| `ex.*.js` | one exercise per line, 11 `\|`-separated fields | 7 answers each (how-to, mistakes, muscles, alternatives, progressions, sets/reps, safety) |
| `foods.js` | name, aliases, serving, kcal, P, C, F, tip | 4 answers each |
| `injuries.js` | 9 fields | 6 answers each |
| `supplements.js`, `stretches.js`, `muscles.js` | see header comments | 3 to 5 each |
| `plans.js` | generator | goal x level x days plans, home plans, 7-day schedules |
| `general.*.js` | `Q: question ~ paraphrase`, `A: answer` (`;;` = new line) | 1 each |

Have a qualified coach or doctor review injury and health text before launch. The entries are conservative general education, but they are written by an AI.

### Testing
```
npm run test:fitbot        # routing, safety, scope, calculators, 2000+ entry check
npm run test:foodportion   # scan-meal portion logic
```
Add a case to `scripts/testFitbot.js` whenever you find a question that is answered wrongly, then fix the KB or thresholds.

### Growing coverage
Questions that reach the LLM are the gaps in the KB. Nothing is logged by default (members' health questions are sensitive). To grow the KB, either log only the anonymised, truncated text of LLM-answered questions behind a flag, with a short retention, or review a sample with members' consent.

## Scan Meal: portion prompt

The vision model returns per item: a natural unit (roti, katori, slice, g), how many units, grams per unit, nutrition per 100 g, and whether the portion can be judged from the photo. Macros are always `per100g x grams / 100`.

- The member is asked "How much did you have?" **only** if an item worth at least 60 kcal could not be sized (deep or opaque bowl, no scale reference, unknown drink volume) and either overall confidence is not "high" or that item is 150 kcal or more. At most 3 items are asked about, largest first. Countable items (rotis, eggs, fruit) are never asked about.
- `PATCH /api/member-portal/food-scan/:id/portions` with `{ portions: [{ index, units | grams }] }` or `{ skip: true }` recalculates exactly from the AI's per-100 g values. There is no second AI call.
- `scan.portionStatus`: `not_needed`, `needed`, `confirmed`, `skipped`.

## Other changes made while here
- The chat route no longer forwards client-supplied roles to the LLM (a client could send a `system` message). Messages are sanitised, length-capped and turn-ordered in `llm.js`.
- Chat replies are HTML-escaped before rendering in `Chat.jsx`.
- Gemini API keys are sent in the `x-goog-api-key` header instead of the URL, and Gemini chat calls now disable thinking tokens (they could previously consume the whole output budget and return nothing). Shared in `utils/geminiConfig.js`.
- New per-member limits: 20 chat messages/min and `FITBOT_DAILY_LLM_LIMIT` LLM answers/day (`models/ChatUsage.js`).
