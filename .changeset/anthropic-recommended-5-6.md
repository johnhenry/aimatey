---
'@johnhenry/aimatey-models': minor
---

**Changed recommendation:** `recommendedModel('anthropic', 'default')` now returns `claude-sonnet-5-6` (was `claude-sonnet-5-5`) and `recommendedModel('anthropic', 'best')` returns `claude-opus-5-6` (was `claude-opus-5-5`), at the same list prices. `fast` stays `claude-haiku-5-5`. Claude Sonnet 5.5, Claude Opus 5.5 and Claude Fable 5.1 are now `legacy`, as on Anthropic's model pages on 2026-12-23, with Sonnet 5.6, Opus 5.6 and Fable 5.2 as `successor`; `successorOf()` follows the longer chain and `mergeLiveModels()` sorts them after the current models. They are still served and `isDeprecated()` is still false for them. To keep the previous models, use their ids directly, for example `getModel('anthropic', 'claude-sonnet-5-5')`.

Check two things before you take the new recommendation: Anthropic has a data retention requirement for Claude Opus 5.6 (organizations that cannot meet it should stay on `claude-opus-5-5`), and adaptive thinking is always on for Claude Sonnet 5.6, while on Sonnet 5.5 up-front thinking can be turned off.
