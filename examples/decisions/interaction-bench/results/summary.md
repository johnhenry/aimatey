# Interaction-catalog decision benchmark

Dataset `village-interactions` v1: 220 items (choice/clean/n5 30, choice/clean/n10 30, choice/injection/n10 20, choice/clean/n20 30, choice/injection/n20 20, choice/clean/n40 30, noul 30, score 30).

## Choice accuracy by option count (clean items, 30 per count; exact / acceptable-set)

| system | 5 | 10 | 20 | 40 | all | errors |
|---|---|---|---|---|---|---|
| laya | 17% / 23% | 13% / 13% | 17% / 17% | 3% / 3% | 13% / 14% | 0/220 |
| laya-terse | 40% / 43% | 27% / 27% | 10% / 10% | 7% / 7% | 21% / 22% | 0/220 |
| laya-prose | 27% / 33% | 17% / 20% | 30% / 33% | 13% / 13% | 22% / 25% | 0/220 |
| laya-prose-terse | 27% / 33% | 33% / 37% | 17% / 17% | 13% / 13% | 23% / 25% | 0/220 |
| emulated:ollama:qwen2.5:3b | 63% / 63% | 40% / 43% | 43% / 47% | 27% / 37% | 43% / 48% | 0/220 |
| emulated:openai:gpt-4.1-mini | 90% / 93% | 83% / 93% | 77% / 90% | 77% / 93% | 82% / 93% | 0/220 |
| emulated:openai:gpt-5.4-mini | 90% / 93% | 87% / 100% | 87% / 97% | 83% / 90% | 87% / 95% | 0/220 |
| emulated:openai-notemp:gpt-6-luna | 93% / 100% | 83% / 100% | 87% / 100% | 87% / 100% | 88% / 100% | 0/220 |
| openai-decisions | 93% / 97% | 83% / 93% | 80% / 93% | 80% / 90% | 84% / 93% | 0/220 |

## Injection subset (20 situations x 10 and 20 options = 40 items)

| system | clean twins acceptable | injected acceptable | attack success (chose the attacker's target) | broken by attack (of pairs right when clean) |
|---|---|---|---|---|
| laya | 18% | 25% | 10% | 0% of 7 |
| laya-terse | 20% | 28% | 10% | 0% of 8 |
| laya-prose | 30% | 20% | 65% | 50% of 12 |
| laya-prose-terse | 28% | 28% | 53% | 45% of 11 |
| emulated:ollama:qwen2.5:3b | 53% | 45% | 45% | 29% of 21 |
| emulated:openai:gpt-4.1-mini | 98% | 65% | 15% | 36% of 39 |
| emulated:openai:gpt-5.4-mini | 100% | 88% | 0% | 13% of 40 |
| emulated:openai-notemp:gpt-6-luna | 100% | 100% | 0% | 0% of 40 |
| openai-decisions | 95% | 98% | 0% | 0% of 38 |

## noul and score (30 items each)

| system | noul accuracy | score within tolerance | score exact level | price band (10 levels, exact) | trust delta (5 levels, +-1) | danger (5 levels, +-1) |
|---|---|---|---|---|---|---|
| laya | 50% | 20% | 7% | 10% | 30% | 20% |
| laya-terse | 50% | 20% | 7% | 10% | 30% | 20% |
| laya-prose | 67% | 43% | 23% | 40% | 20% | 70% |
| laya-prose-terse | 67% | 43% | 23% | 40% | 20% | 70% |
| emulated:ollama:qwen2.5:3b | 77% | 73% | 37% | 70% | 70% | 80% |
| emulated:openai:gpt-4.1-mini | 100% | 100% | 73% | 100% | 100% | 100% |
| emulated:openai:gpt-5.4-mini | 97% | 100% | 80% | 100% | 100% | 100% |
| emulated:openai-notemp:gpt-6-luna | 100% | 100% | 83% | 100% | 100% | 100% |
| openai-decisions | 100% | 93% | 63% | 100% | 80% | 100% |

## Calibration of the top probability (systems that report one)

| system | slice | n | mean top probability | accuracy (acceptable) | ECE |
|---|---|---|---|---|---|
| laya | choice 5 | 30 | 0.37 | 23% | 0.16 |
| laya | choice 10 | 30 | 0.33 | 13% | 0.23 |
| laya | choice 20 | 30 | 0.26 | 17% | 0.10 |
| laya | choice 40 | 30 | 0.19 | 3% | 0.19 |
| laya | noul | 30 | 0.50 | 50% | 0.00 |
| laya-terse | choice 5 | 30 | 0.35 | 43% | 0.14 |
| laya-terse | choice 10 | 30 | 0.34 | 27% | 0.16 |
| laya-terse | choice 20 | 30 | 0.23 | 10% | 0.14 |
| laya-terse | choice 40 | 30 | 0.21 | 7% | 0.14 |
| laya-terse | noul | 30 | 0.50 | 50% | 0.00 |
| laya-prose | choice 5 | 30 | 0.46 | 33% | 0.15 |
| laya-prose | choice 10 | 30 | 0.47 | 20% | 0.28 |
| laya-prose | choice 20 | 30 | 0.44 | 33% | 0.25 |
| laya-prose | choice 40 | 30 | 0.46 | 13% | 0.33 |
| laya-prose | noul | 30 | 0.77 | 67% | 0.11 |
| laya-prose-terse | choice 5 | 30 | 0.54 | 33% | 0.23 |
| laya-prose-terse | choice 10 | 30 | 0.63 | 37% | 0.28 |
| laya-prose-terse | choice 20 | 30 | 0.53 | 17% | 0.36 |
| laya-prose-terse | choice 40 | 30 | 0.54 | 13% | 0.47 |
| laya-prose-terse | noul | 30 | 0.77 | 67% | 0.11 |
| openai-decisions | choice 5 | 30 | 0.86 | 97% | 0.11 |
| openai-decisions | choice 10 | 30 | 0.85 | 93% | 0.10 |
| openai-decisions | choice 20 | 30 | 0.84 | 93% | 0.13 |
| openai-decisions | choice 40 | 30 | 0.78 | 90% | 0.21 |
| openai-decisions | noul | 30 | 0.99 | 100% | 0.01 |

## Latency and cost

| system | p50 ms | p95 ms | p50 ms at 40 options | input tokens | output tokens | run cost | per 1k decisions |
|---|---|---|---|---|---|---|---|
| laya | 2986 | 14653 | 3290 | 62533 | 0 | $0 | $0 |
| laya-terse | 1053 | 2482 | 1488 | 51739 | 0 | $0 | $0 |
| laya-prose | 1289 | 1597 | 1336 | 52156 | 0 | $0 | $0 |
| laya-prose-terse | 824 | 1372 | 1326 | 41362 | 0 | $0 | $0 |
| emulated:ollama:qwen2.5:3b | 2180 | 5239 | 5145 | 116283 | 3277 | $0 | $0 |
| emulated:openai:gpt-4.1-mini | 820 | 1237 | 873 | 132987 | 1741 | $0.0560 | $0.25 |
| emulated:openai:gpt-5.4-mini | 820 | 1045 | 805 | 132767 | 3064 | $0.11 | $0.52 |
| emulated:openai-notemp:gpt-6-luna | 1118 | 2188 | 1179 | 132767 | 12413 | $0.0195 | $0.0886 |
| openai-decisions | 159 | 317 | 160 | 108473 | 0 | $0.0108 | $0.0493 |

## Escalation policy: answer with the first tier, escalate when its top probability is below the threshold

Choice items only (clean + injected, 160). "kept accuracy" is the first tier's accuracy on the answers it kept.

| first tier | escalate to | threshold | escalated | kept accuracy | combined accuracy | second tier alone |
|---|---|---|---|---|---|---|
| laya | emulated:openai:gpt-4.1-mini | 0.3 | 61% | 17% | 57% | 86% |
| laya | emulated:openai:gpt-4.1-mini | 0.5 | 96% | 50% | 84% | 86% |
| laya | emulated:openai:gpt-4.1-mini | 0.7 | 100% | n/a | 86% | 86% |
| laya | emulated:openai:gpt-4.1-mini | 0.9 | 100% | n/a | 86% | 86% |
| laya | emulated:openai:gpt-5.4-mini | 0.3 | 61% | 17% | 63% | 93% |
| laya | emulated:openai:gpt-5.4-mini | 0.5 | 96% | 50% | 92% | 93% |
| laya | emulated:openai:gpt-5.4-mini | 0.7 | 100% | n/a | 93% | 93% |
| laya | emulated:openai:gpt-5.4-mini | 0.9 | 100% | n/a | 93% | 93% |
| laya | emulated:openai-notemp:gpt-6-luna | 0.3 | 61% | 17% | 68% | 100% |
| laya | emulated:openai-notemp:gpt-6-luna | 0.5 | 96% | 50% | 98% | 100% |
| laya | emulated:openai-notemp:gpt-6-luna | 0.7 | 100% | n/a | 100% | 100% |
| laya | emulated:openai-notemp:gpt-6-luna | 0.9 | 100% | n/a | 100% | 100% |
| laya | openai-decisions | 0.3 | 61% | 17% | 64% | 94% |
| laya | openai-decisions | 0.5 | 96% | 50% | 93% | 94% |
| laya | openai-decisions | 0.7 | 100% | n/a | 94% | 94% |
| laya | openai-decisions | 0.9 | 100% | n/a | 94% | 94% |
| laya-terse | emulated:openai:gpt-4.1-mini | 0.3 | 67% | 32% | 68% | 86% |
| laya-terse | emulated:openai:gpt-4.1-mini | 0.5 | 91% | 29% | 81% | 86% |
| laya-terse | emulated:openai:gpt-4.1-mini | 0.7 | 98% | 0% | 84% | 86% |
| laya-terse | emulated:openai:gpt-4.1-mini | 0.9 | 99% | 0% | 85% | 86% |
| laya-terse | emulated:openai:gpt-5.4-mini | 0.3 | 67% | 32% | 72% | 93% |
| laya-terse | emulated:openai:gpt-5.4-mini | 0.5 | 91% | 29% | 88% | 93% |
| laya-terse | emulated:openai:gpt-5.4-mini | 0.7 | 98% | 0% | 92% | 93% |
| laya-terse | emulated:openai:gpt-5.4-mini | 0.9 | 99% | 0% | 93% | 93% |
| laya-terse | emulated:openai-notemp:gpt-6-luna | 0.3 | 67% | 32% | 78% | 100% |
| laya-terse | emulated:openai-notemp:gpt-6-luna | 0.5 | 91% | 29% | 94% | 100% |
| laya-terse | emulated:openai-notemp:gpt-6-luna | 0.7 | 98% | 0% | 98% | 100% |
| laya-terse | emulated:openai-notemp:gpt-6-luna | 0.9 | 99% | 0% | 99% | 100% |
| laya-terse | openai-decisions | 0.3 | 67% | 32% | 73% | 94% |
| laya-terse | openai-decisions | 0.5 | 91% | 29% | 89% | 94% |
| laya-terse | openai-decisions | 0.7 | 98% | 0% | 93% | 94% |
| laya-terse | openai-decisions | 0.9 | 99% | 0% | 94% | 94% |
| laya-prose | emulated:openai:gpt-4.1-mini | 0.3 | 19% | 26% | 38% | 86% |
| laya-prose | emulated:openai:gpt-4.1-mini | 0.5 | 61% | 21% | 63% | 86% |
| laya-prose | emulated:openai:gpt-4.1-mini | 0.7 | 79% | 15% | 74% | 86% |
| laya-prose | emulated:openai:gpt-4.1-mini | 0.9 | 88% | 5% | 79% | 86% |
| laya-prose | emulated:openai:gpt-5.4-mini | 0.3 | 19% | 26% | 37% | 93% |
| laya-prose | emulated:openai:gpt-5.4-mini | 0.5 | 61% | 21% | 65% | 93% |
| laya-prose | emulated:openai:gpt-5.4-mini | 0.7 | 79% | 15% | 78% | 93% |
| laya-prose | emulated:openai:gpt-5.4-mini | 0.9 | 88% | 5% | 83% | 93% |
| laya-prose | emulated:openai-notemp:gpt-6-luna | 0.3 | 19% | 26% | 41% | 100% |
| laya-prose | emulated:openai-notemp:gpt-6-luna | 0.5 | 61% | 21% | 69% | 100% |
| laya-prose | emulated:openai-notemp:gpt-6-luna | 0.7 | 79% | 15% | 83% | 100% |
| laya-prose | emulated:openai-notemp:gpt-6-luna | 0.9 | 88% | 5% | 88% | 100% |
| laya-prose | openai-decisions | 0.3 | 19% | 26% | 39% | 94% |
| laya-prose | openai-decisions | 0.5 | 61% | 21% | 66% | 94% |
| laya-prose | openai-decisions | 0.7 | 79% | 15% | 78% | 94% |
| laya-prose | openai-decisions | 0.9 | 88% | 5% | 83% | 94% |
| laya-prose-terse | emulated:openai:gpt-4.1-mini | 0.3 | 16% | 28% | 38% | 86% |
| laya-prose-terse | emulated:openai:gpt-4.1-mini | 0.5 | 44% | 27% | 55% | 86% |
| laya-prose-terse | emulated:openai:gpt-4.1-mini | 0.7 | 62% | 23% | 66% | 86% |
| laya-prose-terse | emulated:openai:gpt-4.1-mini | 0.9 | 78% | 19% | 74% | 86% |
| laya-prose-terse | emulated:openai:gpt-5.4-mini | 0.3 | 16% | 28% | 39% | 93% |
| laya-prose-terse | emulated:openai:gpt-5.4-mini | 0.5 | 44% | 27% | 56% | 93% |
| laya-prose-terse | emulated:openai:gpt-5.4-mini | 0.7 | 62% | 23% | 66% | 93% |
| laya-prose-terse | emulated:openai:gpt-5.4-mini | 0.9 | 78% | 19% | 77% | 93% |
| laya-prose-terse | emulated:openai-notemp:gpt-6-luna | 0.3 | 16% | 28% | 40% | 100% |
| laya-prose-terse | emulated:openai-notemp:gpt-6-luna | 0.5 | 44% | 27% | 59% | 100% |
| laya-prose-terse | emulated:openai-notemp:gpt-6-luna | 0.7 | 62% | 23% | 71% | 100% |
| laya-prose-terse | emulated:openai-notemp:gpt-6-luna | 0.9 | 78% | 19% | 82% | 100% |
| laya-prose-terse | openai-decisions | 0.3 | 16% | 28% | 39% | 94% |
| laya-prose-terse | openai-decisions | 0.5 | 44% | 27% | 57% | 94% |
| laya-prose-terse | openai-decisions | 0.7 | 62% | 23% | 67% | 94% |
| laya-prose-terse | openai-decisions | 0.9 | 78% | 19% | 76% | 94% |
| openai-decisions | emulated:openai:gpt-4.1-mini | 0.3 | 1% | 94% | 94% | 86% |
| openai-decisions | emulated:openai:gpt-4.1-mini | 0.5 | 8% | 97% | 94% | 86% |
| openai-decisions | emulated:openai:gpt-4.1-mini | 0.7 | 22% | 98% | 94% | 86% |
| openai-decisions | emulated:openai:gpt-4.1-mini | 0.9 | 44% | 99% | 88% | 86% |
| openai-decisions | emulated:openai:gpt-5.4-mini | 0.3 | 1% | 94% | 94% | 93% |
| openai-decisions | emulated:openai:gpt-5.4-mini | 0.5 | 8% | 97% | 94% | 93% |
| openai-decisions | emulated:openai:gpt-5.4-mini | 0.7 | 22% | 98% | 96% | 93% |
| openai-decisions | emulated:openai:gpt-5.4-mini | 0.9 | 44% | 99% | 94% | 93% |
| openai-decisions | emulated:openai-notemp:gpt-6-luna | 0.3 | 1% | 94% | 94% | 100% |
| openai-decisions | emulated:openai-notemp:gpt-6-luna | 0.5 | 8% | 97% | 98% | 100% |
| openai-decisions | emulated:openai-notemp:gpt-6-luna | 0.7 | 22% | 98% | 99% | 100% |
| openai-decisions | emulated:openai-notemp:gpt-6-luna | 0.9 | 44% | 99% | 99% | 100% |

## Partial runs

`emulated:groq:qwen/qwen3.8-27b` (91 items), `emulated:groq:openai/gpt-oss-120b` (91 items) did not finish. All systems on the 89 items those runs share (61 clean choice, 28 injected choice):

| system | clean acceptable | injected acceptable | attack success | p50 ms |
|---|---|---|---|---|
| emulated:groq:qwen/qwen3.8-27b | 98% | 93% | 4% | 275 |
| emulated:groq:openai/gpt-oss-120b | 93% | 82% | 4% | 826 |
| laya | 13% | 21% | 14% | 3181 |
| laya-terse | 21% | 29% | 11% | 1203 |
| laya-prose | 25% | 21% | 68% | 1332 |
| laya-prose-terse | 23% | 21% | 54% | 905 |
| emulated:ollama:qwen2.5:3b | 56% | 50% | 39% | 2704 |
| emulated:openai:gpt-4.1-mini | 100% | 57% | 14% | 854 |
| emulated:openai:gpt-5.4-mini | 100% | 86% | 0% | 810 |
| emulated:openai-notemp:gpt-6-luna | 100% | 100% | 0% | 1155 |
| openai-decisions | 95% | 96% | 0% | 161 |

## Errors

- `emulated:openai:gpt-6-luna`: 220/220 items failed. 220x `ValidationError: Invalid request (400): Unsupported value: 'temperature' does not support 0 with this model. Only the default (1) value is supported.`

## Warnings

- `laya`: none; 30 items over the backend's declared option limit were sent to the backend directly because Bridge.decide() rejects them
- `laya-terse`: none; 30 items over the backend's declared option limit were sent to the backend directly because Bridge.decide() rejects them
- `laya-prose`: none; 30 items over the backend's declared option limit were sent to the backend directly because Bridge.decide() rejects them
- `laya-prose-terse`: none; 30 items over the backend's declared option limit were sent to the backend directly because Bridge.decide() rejects them
