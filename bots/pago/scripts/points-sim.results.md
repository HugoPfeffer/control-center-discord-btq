# Pago points simulation (400 seeded groups of 9 members per season length, mulberry32, common random numbers across systems)

Self-checks passed: FAITHFUL 30 perfect = 84 and rest/break = 20; FORGIVING trace = 33 (streak 3); COMPETITIVE example = 15 (streak 2); HUGO literal 1,1,2,2,5 break(-5) +1 = 7.

## Season 30 days

### Final points per archetype: mean (p10-p90); check-ins = mean count

| archetype               | check-ins | CURRENT          | HUGO-LITERAL       | HUGO-LIT(s>=1)     | FAITHFUL         | FORGIVING        | COMPETITIVE      | SYNTH-R1         | SYNTH-R2         | SYNTH-W2         | WEEKEND@5        | SYNTH-R1@5       |
| ----------------------- | --------- | ---------------- | ------------------ | ------------------ | ---------------- | ---------------- | ---------------- | ---------------- | ---------------- | ---------------- | ---------------- | ---------------- |
| daily grinder 97%       | 29.1      | 29.1 (28.0-30.0) | 118.5 (91.0-136.0) | 118.4 (91.0-136.0) | 80.9 (78.0-84.0) | 78.5 (76.0-82.0) | 79.3 (76.0-82.0) | 78.5 (76.0-82.0) | 79.3 (76.0-82.0) | 79.3 (76.0-82.0) | 77.4 (68.0-84.0) | 80.6 (78.0-84.0) |
| consistent 6/7          | 24.9      | 24.9 (24.0-26.0) | 41.4 (34.0-46.0)   | 40.6 (33.0-46.0)   | 63.9 (52.0-72.0) | 60.9 (48.0-70.0) | 66.4 (64.0-70.0) | 60.9 (48.0-70.0) | 66.0 (61.0-70.0) | 66.5 (64.0-70.0) | 46.7 (36.0-72.0) | 63.5 (51.9-72.0) |
| weekday-only 5/7        | 21.3      | 21.3 (20.0-22.0) | 24.5 (22.0-26.0)   | 23.9 (20.0-26.0)   | 28.7 (26.0-30.0) | 28.4 (26.0-30.0) | 50.8 (41.0-58.0) | 28.4 (26.0-30.0) | 51.0 (41.0-58.0) | 51.4 (42.0-58.0) | 53.7 (44.0-60.0) | 28.4 (26.0-30.0) |
| good-but-flaky 80%      | 24.0      | 24.0 (21.0-27.0) | 53.0 (27.0-85.0)   | 51.2 (24.0-83.0)   | 55.0 (38.0-72.0) | 48.5 (32.0-64.0) | 59.1 (44.0-73.0) | 48.5 (32.0-64.0) | 56.8 (39.9-73.0) | 59.6 (45.0-73.0) | 46.8 (32.0-63.0) | 51.7 (35.0-67.0) |
| weekend warrior 2-3/wk  | 9.6       | 9.6 (8.0-11.0)   | 9.0 (8.0-10.0)     | 4.4 (3.0-6.0)      | 9.9 (8.0-12.0)   | 9.9 (8.0-12.0)   | 9.0 (8.0-11.0)   | 9.9 (8.0-12.0)   | 10.0 (8.0-12.0)  | 10.0 (8.0-12.0)  | 9.7 (8.0-11.0)   | 9.9 (8.0-12.0)   |
| streaky bursts          | 21.6      | 21.6 (18.0-25.0) | 65.2 (43.9-87.0)   | 65.2 (43.9-87.0)   | 47.3 (36.0-59.0) | 43.0 (32.0-54.0) | 46.2 (31.0-64.0) | 43.0 (32.0-54.0) | 46.3 (33.0-61.0) | 47.3 (33.0-64.0) | 46.8 (35.0-58.0) | 46.8 (35.0-58.0) |
| latecomer (day 20, 90%) | 9.0       | 9.0 (8.0-10.0)   | 23.7 (8.0-36.0)    | 23.4 (8.0-36.0)    | 20.2 (11.9-24.0) | 18.3 (11.0-22.0) | 18.9 (16.0-22.0) | 18.3 (11.0-22.0) | 18.9 (16.0-22.0) | 19.0 (16.0-22.0) | 18.5 (10.0-24.0) | 20.0 (11.0-24.0) |
| comeback (away d10-23)  | 14.3      | 14.3 (13.0-16.0) | 31.5 (16.0-47.0)   | 30.7 (15.9-47.0)   | 28.4 (21.0-34.0) | 25.0 (19.0-30.0) | 24.6 (20.0-29.0) | 25.0 (19.0-30.0) | 25.6 (21.0-30.0) | 25.7 (21.0-30.0) | 26.5 (19.0-34.0) | 28.1 (21.0-34.0) |
| casual 40%              | 11.8      | 11.8 (9.0-15.0)  | 11.8 (8.0-16.0)    | 5.8 (2.0-11.0)     | 13.9 (9.0-20.0)  | 13.4 (9.0-19.0)  | 13.7 (8.0-21.0)  | 13.4 (9.0-19.0)  | 14.5 (9.0-21.0)  | 15.2 (9.0-23.0)  | 13.2 (9.0-19.0)  | 13.6 (9.0-20.0)  |

### Points per check-in (effective multiplier) per archetype

| archetype               | CURRENT | HUGO-LITERAL | HUGO-LIT(s>=1) | FAITHFUL | FORGIVING | COMPETITIVE | SYNTH-R1 | SYNTH-R2 | SYNTH-W2 | WEEKEND@5 | SYNTH-R1@5 |
| ----------------------- | ------- | ------------ | -------------- | -------- | --------- | ----------- | -------- | -------- | -------- | --------- | ---------- |
| daily grinder 97%       | 1.00    | 4.07         | 4.06           | 2.78     | 2.70      | 2.72        | 2.70     | 2.72     | 2.72     | 2.66      | 2.77       |
| consistent 6/7          | 1.00    | 1.66         | 1.63           | 2.56     | 2.44      | 2.67        | 2.44     | 2.65     | 2.67     | 1.87      | 2.55       |
| weekday-only 5/7        | 1.00    | 1.15         | 1.12           | 1.35     | 1.33      | 2.39        | 1.33     | 2.40     | 2.41     | 2.52      | 1.33       |
| good-but-flaky 80%      | 1.00    | 2.21         | 2.14           | 2.29     | 2.02      | 2.47        | 2.02     | 2.37     | 2.49     | 1.95      | 2.16       |
| weekend warrior 2-3/wk  | 1.00    | 0.93         | 0.46           | 1.03     | 1.02      | 0.93        | 1.02     | 1.04     | 1.04     | 1.00      | 1.02       |
| streaky bursts          | 1.00    | 3.02         | 3.02           | 2.19     | 1.99      | 2.14        | 1.99     | 2.14     | 2.19     | 2.17      | 2.17       |
| latecomer (day 20, 90%) | 1.00    | 2.63         | 2.60           | 2.24     | 2.03      | 2.10        | 2.03     | 2.10     | 2.10     | 2.05      | 2.22       |
| comeback (away d10-23)  | 1.00    | 2.19         | 2.14           | 1.98     | 1.75      | 1.72        | 1.75     | 1.79     | 1.79     | 1.85      | 1.96       |
| casual 40%              | 1.00    | 1.00         | 0.49           | 1.18     | 1.13      | 1.16        | 1.13     | 1.23     | 1.29     | 1.12      | 1.15       |

### Summary metrics

| metric                                                     | CURRENT | HUGO-LITERAL | HUGO-LIT(s>=1) | FAITHFUL | FORGIVING | COMPETITIVE | SYNTH-R1 | SYNTH-R2 | SYNTH-W2 | WEEKEND@5 | SYNTH-R1@5 |
| ---------------------------------------------------------- | ------- | ------------ | -------------- | -------- | --------- | ----------- | -------- | -------- | -------- | --------- | ---------- |
| Kendall tau vs check-in ranking (mean per group)           | 1.00    | 0.70         | 0.67           | 0.84     | 0.86      | 0.89        | 0.86     | 0.88     | 0.89     | 0.77      | 0.83       |
| Kendall tau of archetype means vs check-in means           | 1.00    | 0.67         | 0.67           | 0.89     | 0.89      | 0.83        | 0.89     | 0.83     | 0.83     | 0.56      | 0.89       |
| leader / median (mean per group)                           | 1.44    | 3.82         | 3.92           | 2.68     | 2.76      | 2.00        | 2.76     | 1.98     | 1.92     | 2.12      | 2.69       |
| effective points per check-in (all members)                | 1.00    | 2.28         | 2.19           | 2.10     | 1.97      | 2.22        | 1.97     | 2.22     | 2.26     | 2.05      | 2.07       |
| max single-day loss seen                                   | 0       | 5            | 5              | 2        | 2         | 3           | 2        | 2        | 2        | 2         | 2          |
| streak breaks per member-season (penalised or not)         | 3.50    | 3.50         | 3.50           | 2.14     | 2.34      | 1.16        | 2.34     | 1.34     | 1.16     | 2.62      | 2.34       |
| points lost to penalties per member-season                 | 0.00    | 7.72         | 9.37           | 2.15     | 1.74      | 1.60        | 1.74     | 1.08     | 0.96     | 2.21      | 2.27       |
| floor binds (at_risk > balance) per 1000 member-seasons    | 0.0     | 0.0          | 0.0            | 0.0      | 0.0       | 0.0         | 0.0      | 0.0      | 0.0      | 0.0       | 0.0        |
| penalty took balance to exactly 0, per 1000 member-seasons | 0.0     | 0.0          | 299.7          | 0.0      | 0.0       | 0.0         | 0.0      | 0.0      | 0.0      | 0.0       | 0.0        |
| 6/7 beats 80% (share of groups)                            | 64%     | 35%          | 37%            | 70%      | 77%       | 69%         | 77%      | 72%      | 69%      | 46%       | 77%        |
| 6/7 points / 80% points (mean ratio)                       | 1.05    | 0.94         | 1.00           | 1.24     | 1.36      | 1.18        | 1.36     | 1.23     | 1.16     | 1.08      | 1.32       |

### Archetype rank order by mean points (1 = top)

- by check-ins: grinder > six7 > flaky80 > streaky > five7 > comeback > casual > weekend > late
- CURRENT: grinder > six7 > flaky80 > streaky > five7 > comeback > casual > weekend > late
- HUGO-LITERAL: grinder > streaky > flaky80 > six7 > comeback > five7 > late > casual > weekend
- HUGO-LIT(s>=1): grinder > streaky > flaky80 > six7 > comeback > five7 > late > casual > weekend
- FAITHFUL: grinder > six7 > flaky80 > streaky > five7 > comeback > late > casual > weekend
- FORGIVING: grinder > six7 > flaky80 > streaky > five7 > comeback > late > casual > weekend
- COMPETITIVE: grinder > six7 > flaky80 > five7 > streaky > comeback > late > casual > weekend
- SYNTH-R1: grinder > six7 > flaky80 > streaky > five7 > comeback > late > casual > weekend
- SYNTH-R2: grinder > six7 > flaky80 > five7 > streaky > comeback > late > casual > weekend
- SYNTH-W2: grinder > six7 > flaky80 > five7 > streaky > comeback > late > casual > weekend
- WEEKEND@5: grinder > five7 > streaky > flaky80 > six7 > comeback > late > casual > weekend
- SYNTH-R1@5: grinder > six7 > flaky80 > streaky > five7 > comeback > late > casual > weekend

## Season 60 days

### Final points per archetype: mean (p10-p90); check-ins = mean count

| archetype               | check-ins | CURRENT          | HUGO-LITERAL        | HUGO-LIT(s>=1)      | FAITHFUL            | FORGIVING           | COMPETITIVE         | SYNTH-R1            | SYNTH-R2            | SYNTH-W2            | WEEKEND@5           | SYNTH-R1@5          |
| ----------------------- | --------- | ---------------- | ------------------- | ------------------- | ------------------- | ------------------- | ------------------- | ------------------- | ------------------- | ------------------- | ------------------- | ------------------- |
| daily grinder 97%       | 58.1      | 58.1 (56.0-60.0) | 246.8 (214.0-286.0) | 246.6 (214.0-286.0) | 167.3 (157.0-174.0) | 163.9 (153.0-172.0) | 166.3 (160.0-172.0) | 163.9 (153.0-172.0) | 166.3 (160.0-172.0) | 166.4 (160.0-172.0) | 159.0 (143.0-174.0) | 166.4 (157.0-174.0) |
| consistent 6/7          | 49.8      | 49.8 (48.0-51.0) | 83.6 (74.0-92.0)    | 82.3 (71.0-92.0)    | 132.1 (117.0-147.0) | 127.4 (109.0-145.0) | 140.6 (135.7-145.0) | 127.4 (109.0-145.0) | 139.8 (129.0-145.0) | 140.7 (135.8-145.0) | 95.1 (73.0-139.0)   | 131.6 (115.0-147.0) |
| weekday-only 5/7        | 42.6      | 42.6 (41.0-44.0) | 50.8 (47.0-54.0)    | 49.8 (44.0-54.0)    | 59.2 (56.0-62.0)    | 58.6 (55.0-62.0)    | 108.8 (93.0-124.0)  | 58.6 (55.0-62.0)    | 109.0 (91.0-124.0)  | 109.9 (95.0-124.0)  | 112.8 (96.0-126.0)  | 58.6 (55.0-62.0)    |
| good-but-flaky 80%      | 48.1      | 48.1 (44.0-52.0) | 110.9 (70.9-153.0)  | 107.3 (65.0-150.1)  | 112.8 (89.0-138.0)  | 101.2 (77.0-127.0)  | 125.0 (102.0-148.0) | 101.2 (77.0-127.0)  | 119.4 (98.0-144.0)  | 126.0 (104.0-148.0) | 95.8 (73.9-120.0)   | 107.1 (83.0-132.0)  |
| weekend warrior 2-3/wk  | 19.3      | 19.3 (17.0-21.0) | 18.0 (16.0-20.0)    | 8.9 (7.0-11.0)      | 19.5 (17.0-22.0)    | 19.4 (17.0-22.0)    | 16.8 (15.0-19.0)    | 19.4 (17.0-22.0)    | 19.6 (17.0-22.0)    | 19.6 (17.0-22.0)    | 19.4 (17.0-21.0)    | 19.4 (17.0-22.0)    |
| streaky bursts          | 43.2      | 43.2 (40.0-47.0) | 131.9 (105.0-159.0) | 131.9 (105.0-159.0) | 95.2 (81.0-109.0)   | 86.6 (73.0-100.0)   | 94.0 (75.0-114.2)   | 86.6 (73.0-100.0)   | 93.8 (76.0-113.0)   | 96.8 (79.0-116.1)   | 95.1 (80.9-109.0)   | 94.2 (80.0-108.0)   |
| latecomer (day 20, 90%) | 36.1      | 36.1 (33.0-38.0) | 116.5 (77.0-157.0)  | 115.7 (76.0-157.0)  | 96.0 (79.9-108.0)   | 90.5 (71.9-106.0)   | 98.8 (86.0-106.0)   | 90.5 (71.9-106.0)   | 97.8 (84.0-106.0)   | 98.9 (87.0-106.0)   | 85.8 (68.0-103.0)   | 93.9 (76.0-108.0)   |
| comeback (away d10-23)  | 41.5      | 41.5 (39.0-44.0) | 124.5 (87.9-164.0)  | 123.4 (87.0-163.0)  | 105.5 (91.0-118.0)  | 98.2 (82.9-114.0)   | 104.4 (93.9-113.0)  | 98.2 (82.9-114.0)   | 104.5 (92.0-114.0)  | 105.5 (95.0-114.0)  | 93.9 (77.0-111.0)   | 103.1 (88.0-118.0)  |
| casual 40%              | 24.1      | 24.1 (19.0-29.0) | 24.1 (19.0-31.0)    | 11.9 (6.0-20.0)     | 28.5 (20.0-38.0)    | 27.3 (20.0-35.0)    | 28.5 (19.0-40.0)    | 27.3 (20.0-35.0)    | 29.8 (21.0-40.0)    | 31.8 (22.0-43.0)    | 27.1 (20.0-35.0)    | 27.7 (20.0-37.0)    |

### Points per check-in (effective multiplier) per archetype

| archetype               | CURRENT | HUGO-LITERAL | HUGO-LIT(s>=1) | FAITHFUL | FORGIVING | COMPETITIVE | SYNTH-R1 | SYNTH-R2 | SYNTH-W2 | WEEKEND@5 | SYNTH-R1@5 |
| ----------------------- | ------- | ------------ | -------------- | -------- | --------- | ----------- | -------- | -------- | -------- | --------- | ---------- |
| daily grinder 97%       | 1.00    | 4.24         | 4.24           | 2.88     | 2.82      | 2.86        | 2.82     | 2.86     | 2.86     | 2.73      | 2.86       |
| consistent 6/7          | 1.00    | 1.68         | 1.65           | 2.65     | 2.56      | 2.82        | 2.56     | 2.81     | 2.82     | 1.91      | 2.64       |
| weekday-only 5/7        | 1.00    | 1.19         | 1.17           | 1.39     | 1.38      | 2.55        | 1.38     | 2.56     | 2.58     | 2.65      | 1.38       |
| good-but-flaky 80%      | 1.00    | 2.31         | 2.23           | 2.35     | 2.10      | 2.60        | 2.10     | 2.48     | 2.62     | 1.99      | 2.23       |
| weekend warrior 2-3/wk  | 1.00    | 0.93         | 0.46           | 1.01     | 1.01      | 0.87        | 1.01     | 1.01     | 1.01     | 1.00      | 1.01       |
| streaky bursts          | 1.00    | 3.05         | 3.05           | 2.20     | 2.01      | 2.18        | 2.01     | 2.17     | 2.24     | 2.20      | 2.18       |
| latecomer (day 20, 90%) | 1.00    | 3.23         | 3.21           | 2.66     | 2.51      | 2.74        | 2.51     | 2.71     | 2.74     | 2.38      | 2.60       |
| comeback (away d10-23)  | 1.00    | 3.00         | 2.97           | 2.54     | 2.36      | 2.51        | 2.36     | 2.52     | 2.54     | 2.26      | 2.48       |
| casual 40%              | 1.00    | 1.00         | 0.50           | 1.18     | 1.13      | 1.18        | 1.13     | 1.24     | 1.32     | 1.13      | 1.15       |

### Summary metrics

| metric                                                     | CURRENT | HUGO-LITERAL | HUGO-LIT(s>=1) | FAITHFUL | FORGIVING | COMPETITIVE | SYNTH-R1 | SYNTH-R2 | SYNTH-W2 | WEEKEND@5 | SYNTH-R1@5 |
| ---------------------------------------------------------- | ------- | ------------ | -------------- | -------- | --------- | ----------- | -------- | -------- | -------- | --------- | ---------- |
| Kendall tau vs check-in ranking (mean per group)           | 1.00    | 0.56         | 0.54           | 0.77     | 0.75      | 0.86        | 0.75     | 0.84     | 0.87     | 0.65      | 0.76       |
| Kendall tau of archetype means vs check-in means           | 1.00    | 0.50         | 0.50           | 0.78     | 0.78      | 0.83        | 0.78     | 0.83     | 0.83     | 0.78      | 0.83       |
| leader / median (mean per group)                           | 1.37    | 2.64         | 2.70           | 1.73     | 1.86      | 1.60        | 1.86     | 1.61     | 1.58     | 1.76      | 1.77       |
| effective points per check-in (all members)                | 1.00    | 2.50         | 2.42           | 2.25     | 2.13      | 2.43        | 2.13     | 2.43     | 2.47     | 2.16      | 2.21       |
| max single-day loss seen                                   | 0       | 5            | 5              | 2        | 2         | 3           | 2        | 2        | 2        | 2         | 2          |
| streak breaks per member-season (penalised or not)         | 7.38    | 7.38         | 7.38           | 4.50     | 4.90      | 2.53        | 4.90     | 2.88     | 2.53     | 5.52      | 4.90       |
| points lost to penalties per member-season                 | 0.00    | 17.55        | 20.81          | 4.61     | 3.82      | 3.41        | 3.82     | 2.30     | 2.04     | 5.17      | 4.87       |
| floor binds (at_risk > balance) per 1000 member-seasons    | 0.0     | 0.0          | 0.0            | 0.0      | 0.0       | 0.0         | 0.0      | 0.0      | 0.0      | 0.0       | 0.0        |
| penalty took balance to exactly 0, per 1000 member-seasons | 0.0     | 0.0          | 304.7          | 0.0      | 0.0       | 0.0         | 0.0      | 0.0      | 0.0      | 0.0       | 0.0        |
| 6/7 beats 80% (share of groups)                            | 70%     | 21%          | 24%            | 80%      | 86%       | 80%         | 86%      | 84%      | 80%      | 39%       | 86%        |
| 6/7 points / 80% points (mean ratio)                       | 1.04    | 0.83         | 0.85           | 1.20     | 1.31      | 1.15        | 1.31     | 1.20     | 1.14     | 1.02      | 1.27       |
| latecomer >= group median at day 60 (share)                | 0%      | 88%          | 88%            | 68%      | 72%       | 38%         | 72%      | 40%      | 34%      | 48%       | 67%        |
| latecomer / median at day 60                               | 0.85    | 1.23         | 1.25           | 0.99     | 1.02      | 0.95        | 1.02     | 0.94     | 0.94     | 0.95      | 1.00       |

### Archetype rank order by mean points (1 = top)

- by check-ins: grinder > six7 > flaky80 > streaky > five7 > comeback > late > casual > weekend
- CURRENT: grinder > six7 > flaky80 > streaky > five7 > comeback > late > casual > weekend
- HUGO-LITERAL: grinder > streaky > comeback > late > flaky80 > six7 > five7 > casual > weekend
- HUGO-LIT(s>=1): grinder > streaky > comeback > late > flaky80 > six7 > five7 > casual > weekend
- FAITHFUL: grinder > six7 > flaky80 > comeback > late > streaky > five7 > casual > weekend
- FORGIVING: grinder > six7 > flaky80 > comeback > late > streaky > five7 > casual > weekend
- COMPETITIVE: grinder > six7 > flaky80 > five7 > comeback > late > streaky > casual > weekend
- SYNTH-R1: grinder > six7 > flaky80 > comeback > late > streaky > five7 > casual > weekend
- SYNTH-R2: grinder > six7 > flaky80 > five7 > comeback > late > streaky > casual > weekend
- SYNTH-W2: grinder > six7 > flaky80 > five7 > comeback > late > streaky > casual > weekend
- WEEKEND@5: grinder > five7 > flaky80 > six7 > streaky > comeback > late > casual > weekend
- SYNTH-R1@5: grinder > six7 > flaky80 > comeback > streaky > late > five7 > casual > weekend

## Season 90 days

### Final points per archetype: mean (p10-p90); check-ins = mean count

| archetype               | check-ins | CURRENT          | HUGO-LITERAL        | HUGO-LIT(s>=1)      | FAITHFUL            | FORGIVING           | COMPETITIVE         | SYNTH-R1            | SYNTH-R2            | SYNTH-W2            | WEEKEND@5           | SYNTH-R1@5          |
| ----------------------- | --------- | ---------------- | ------------------- | ------------------- | ------------------- | ------------------- | ------------------- | ------------------- | ------------------- | ------------------- | ------------------- | ------------------- |
| daily grinder 97%       | 87.5      | 87.5 (86.0-89.0) | 381.8 (340.0-412.0) | 381.6 (340.0-412.0) | 255.3 (244.9-261.0) | 251.6 (240.0-259.0) | 254.5 (250.0-259.0) | 251.6 (240.0-259.0) | 254.2 (247.0-259.0) | 254.5 (250.0-259.0) | 243.2 (226.0-261.0) | 254.1 (244.0-261.0) |
| consistent 6/7          | 74.7      | 74.7 (73.0-77.0) | 126.6 (115.0-138.0) | 124.8 (112.0-137.0) | 201.9 (181.0-220.5) | 196.2 (172.0-217.1) | 214.5 (203.0-223.0) | 196.2 (172.0-217.1) | 213.4 (201.0-223.0) | 214.7 (204.0-223.0) | 139.8 (112.0-214.0) | 201.4 (181.0-219.1) |
| weekday-only 5/7        | 63.0      | 63.0 (61.0-65.0) | 73.4 (69.0-78.0)    | 71.9 (66.0-78.0)    | 88.8 (85.0-93.0)    | 87.0 (82.0-92.0)    | 164.1 (144.0-187.0) | 87.0 (82.0-92.0)    | 164.6 (144.0-187.0) | 165.7 (147.0-187.0) | 169.4 (151.9-189.0) | 87.8 (83.0-93.0)    |
| good-but-flaky 80%      | 72.3      | 72.3 (68.0-77.0) | 168.6 (120.0-218.0) | 163.5 (114.0-213.0) | 172.1 (145.0-201.0) | 153.9 (128.0-185.1) | 192.0 (164.0-217.1) | 153.9 (128.0-185.1) | 182.9 (157.0-210.0) | 193.6 (167.9-217.2) | 145.3 (116.0-172.1) | 162.8 (137.0-192.0) |
| weekend warrior 2-3/wk  | 30.1      | 30.1 (27.0-33.0) | 28.2 (26.0-31.0)    | 14.2 (12.0-17.0)    | 30.3 (28.0-33.0)    | 30.3 (28.0-33.0)    | 26.3 (24.0-29.0)    | 30.3 (28.0-33.0)    | 30.5 (28.0-34.0)    | 30.4 (28.0-33.1)    | 30.2 (27.0-33.0)    | 30.3 (28.0-33.0)    |
| streaky bursts          | 64.3      | 64.3 (60.0-69.0) | 197.6 (167.9-226.0) | 197.6 (167.9-226.0) | 141.9 (124.9-158.0) | 129.6 (114.0-146.0) | 140.1 (118.0-163.1) | 129.6 (114.0-146.0) | 140.2 (119.0-160.1) | 144.5 (123.0-166.1) | 142.0 (126.0-157.1) | 140.8 (124.0-156.0) |
| latecomer (day 20, 90%) | 63.1      | 63.1 (60.0-66.0) | 208.8 (156.0-260.0) | 207.6 (155.9-260.0) | 172.1 (151.0-192.0) | 162.8 (139.0-186.0) | 179.0 (164.0-190.0) | 162.8 (139.0-186.0) | 176.7 (159.0-190.0) | 179.2 (165.0-190.0) | 151.9 (127.0-174.0) | 167.8 (145.9-188.1) |
| comeback (away d10-23)  | 68.4      | 68.4 (65.0-72.0) | 216.5 (166.0-267.1) | 214.7 (163.9-265.0) | 179.9 (158.9-199.0) | 169.0 (146.9-191.0) | 183.8 (168.0-197.0) | 169.0 (146.9-191.0) | 182.6 (164.0-198.0) | 185.1 (170.0-198.0) | 160.3 (136.0-184.0) | 175.5 (154.0-195.1) |
| casual 40%              | 36.0      | 36.0 (30.0-42.0) | 36.6 (29.0-47.0)    | 18.6 (10.0-30.1)    | 43.1 (32.0-55.0)    | 41.1 (32.0-51.0)    | 42.9 (30.0-58.1)    | 41.1 (32.0-51.0)    | 45.1 (34.0-58.0)    | 48.1 (35.0-64.0)    | 40.7 (31.9-50.1)    | 42.0 (32.0-53.0)    |

### Points per check-in (effective multiplier) per archetype

| archetype               | CURRENT | HUGO-LITERAL | HUGO-LIT(s>=1) | FAITHFUL | FORGIVING | COMPETITIVE | SYNTH-R1 | SYNTH-R2 | SYNTH-W2 | WEEKEND@5 | SYNTH-R1@5 |
| ----------------------- | ------- | ------------ | -------------- | -------- | --------- | ----------- | -------- | -------- | -------- | --------- | ---------- |
| daily grinder 97%       | 1.00    | 4.36         | 4.36           | 2.92     | 2.88      | 2.91        | 2.88     | 2.90     | 2.91     | 2.78      | 2.90       |
| consistent 6/7          | 1.00    | 1.69         | 1.67           | 2.70     | 2.62      | 2.87        | 2.62     | 2.86     | 2.87     | 1.87      | 2.69       |
| weekday-only 5/7        | 1.00    | 1.16         | 1.14           | 1.41     | 1.38      | 2.60        | 1.38     | 2.61     | 2.63     | 2.69      | 1.39       |
| good-but-flaky 80%      | 1.00    | 2.33         | 2.26           | 2.38     | 2.13      | 2.66        | 2.13     | 2.53     | 2.68     | 2.01      | 2.25       |
| weekend warrior 2-3/wk  | 1.00    | 0.94         | 0.47           | 1.01     | 1.01      | 0.88        | 1.01     | 1.01     | 1.01     | 1.00      | 1.01       |
| streaky bursts          | 1.00    | 3.07         | 3.07           | 2.21     | 2.01      | 2.18        | 2.01     | 2.18     | 2.24     | 2.21      | 2.19       |
| latecomer (day 20, 90%) | 1.00    | 3.31         | 3.29           | 2.73     | 2.58      | 2.84        | 2.58     | 2.80     | 2.84     | 2.41      | 2.66       |
| comeback (away d10-23)  | 1.00    | 3.17         | 3.14           | 2.63     | 2.47      | 2.69        | 2.47     | 2.67     | 2.71     | 2.34      | 2.57       |
| casual 40%              | 1.00    | 1.01         | 0.52           | 1.20     | 1.14      | 1.19        | 1.14     | 1.25     | 1.34     | 1.13      | 1.16       |

### Summary metrics

| metric                                                     | CURRENT | HUGO-LITERAL | HUGO-LIT(s>=1) | FAITHFUL | FORGIVING | COMPETITIVE | SYNTH-R1 | SYNTH-R2 | SYNTH-W2 | WEEKEND@5 | SYNTH-R1@5 |
| ---------------------------------------------------------- | ------- | ------------ | -------------- | -------- | --------- | ----------- | -------- | -------- | -------- | --------- | ---------- |
| Kendall tau vs check-in ranking (mean per group)           | 1.00    | 0.60         | 0.59           | 0.82     | 0.80      | 0.86        | 0.80     | 0.84     | 0.87     | 0.55      | 0.81       |
| Kendall tau of archetype means vs check-in means           | 1.00    | 0.56         | 0.56           | 0.89     | 0.83      | 0.89        | 0.83     | 0.89     | 0.89     | 0.33      | 0.83       |
| leader / median (mean per group)                           | 1.34    | 2.49         | 2.55           | 1.59     | 1.73      | 1.45        | 1.73     | 1.48     | 1.44     | 1.67      | 1.65       |
| effective points per check-in (all members)                | 1.00    | 2.57         | 2.49           | 2.30     | 2.18      | 2.50        | 2.18     | 2.48     | 2.53     | 2.19      | 2.26       |
| max single-day loss seen                                   | 0       | 5            | 5              | 2        | 2         | 3           | 2        | 2        | 2        | 2         | 2          |
| streak breaks per member-season (penalised or not)         | 11.32   | 11.32        | 11.32          | 6.83     | 7.41      | 3.83        | 7.41     | 4.35     | 3.83     | 8.37      | 7.41       |
| points lost to penalties per member-season                 | 0.00    | 27.73        | 32.58          | 7.02     | 5.89      | 5.11        | 5.89     | 3.45     | 3.05     | 8.09      | 7.42       |
| floor binds (at_risk > balance) per 1000 member-seasons    | 0.0     | 0.0          | 0.0            | 0.0      | 0.0       | 0.0         | 0.0      | 0.0      | 0.0      | 0.0       | 0.0        |
| penalty took balance to exactly 0, per 1000 member-seasons | 0.0     | 0.0          | 331.1          | 0.0      | 0.0       | 0.0         | 0.0      | 0.0      | 0.0      | 0.0       | 0.0        |
| 6/7 beats 80% (share of groups)                            | 74%     | 16%          | 19%            | 86%      | 94%       | 86%         | 94%      | 91%      | 86%      | 33%       | 94%        |
| 6/7 points / 80% points (mean ratio)                       | 1.04    | 0.79         | 0.81           | 1.19     | 1.30      | 1.13        | 1.30     | 1.18     | 1.12     | 0.98      | 1.26       |
| latecomer >= group median at day 60 (share)                | 1%      | 90%          | 89%            | 67%      | 71%       | 35%         | 71%      | 36%      | 30%      | 48%       | 66%        |
| latecomer / median at day 60                               | 0.85    | 1.24         | 1.26           | 0.99     | 1.02      | 0.94        | 1.02     | 0.94     | 0.94     | 0.95      | 1.00       |

### Archetype rank order by mean points (1 = top)

- by check-ins: grinder > six7 > flaky80 > comeback > streaky > late > five7 > casual > weekend
- CURRENT: grinder > six7 > flaky80 > comeback > streaky > late > five7 > casual > weekend
- HUGO-LITERAL: grinder > comeback > late > streaky > flaky80 > six7 > five7 > casual > weekend
- HUGO-LIT(s>=1): grinder > comeback > late > streaky > flaky80 > six7 > five7 > casual > weekend
- FAITHFUL: grinder > six7 > comeback > flaky80 > late > streaky > five7 > casual > weekend
- FORGIVING: grinder > six7 > comeback > late > flaky80 > streaky > five7 > casual > weekend
- COMPETITIVE: grinder > six7 > flaky80 > comeback > late > five7 > streaky > casual > weekend
- SYNTH-R1: grinder > six7 > comeback > late > flaky80 > streaky > five7 > casual > weekend
- SYNTH-R2: grinder > six7 > flaky80 > comeback > late > five7 > streaky > casual > weekend
- SYNTH-W2: grinder > six7 > flaky80 > comeback > late > five7 > streaky > casual > weekend
- WEEKEND@5: grinder > five7 > comeback > late > flaky80 > streaky > six7 > casual > weekend
- SYNTH-R1@5: grinder > six7 > comeback > late > flaky80 > streaky > five7 > casual > weekend

## Recovery after one extra miss, consistent 6/7 member (Sunday off, 60 days, extra miss in week 4)

gap = points behind a twin who did not miss, at season end; gap in cap-days = gap / cap points per day; regain = counted check-ins after the break (the break can come days after the miss, when a rest day absorbs it) until the balance is back to its pre-break value; 0 = the miss cost no penalty.

| system         | twin total | twin breaks | miss on | extra breaks | extra break on | extra penalty | final gap | gap in cap-days | check-ins to regain pre-break balance |
| -------------- | ---------- | ----------- | ------- | ------------ | -------------- | ------------- | --------- | --------------- | ------------------------------------- |
| CURRENT        | 52         | 8           | Mon     | 0            | none           | 0             | 1         | 1.0             | 0                                     |
| CURRENT        | 52         | 8           | Wed     | 1            | Wed            | 0             | 1         | 1.0             | 0                                     |
| CURRENT        | 52         | 8           | Sat     | 0            | none           | 0             | 1         | 1.0             | 0                                     |
| HUGO-LITERAL   | 94         | 8           | Mon     | 0            | none           | 0             | 5         | 1.0             | 0                                     |
| HUGO-LITERAL   | 94         | 8           | Wed     | 1            | Wed            | -3            | 7         | 1.4             | 0                                     |
| HUGO-LITERAL   | 94         | 8           | Sat     | 0            | none           | 0             | 5         | 1.0             | 0                                     |
| HUGO-LIT(s>=1) | 94         | 8           | Mon     | 0            | none           | 0             | 5         | 1.0             | 0                                     |
| HUGO-LIT(s>=1) | 94         | 8           | Wed     | 1            | Wed            | -2            | 8         | 1.6             | 0                                     |
| HUGO-LIT(s>=1) | 94         | 8           | Sat     | 0            | none           | 0             | 5         | 1.0             | 0                                     |
| FAITHFUL       | 150        | 0           | Mon     | 1            | Sun            | 2             | 11        | 3.7             | 2                                     |
| FAITHFUL       | 150        | 0           | Wed     | 1            | Sun            | 2             | 11        | 3.7             | 2                                     |
| FAITHFUL       | 150        | 0           | Sat     | 1            | Sun            | 2             | 11        | 3.7             | 2                                     |
| FORGIVING      | 148        | 0           | Mon     | 1            | Mon            | 2             | 13        | 4.3             | 2                                     |
| FORGIVING      | 148        | 0           | Wed     | 1            | Wed            | 2             | 13        | 4.3             | 2                                     |
| FORGIVING      | 148        | 0           | Sat     | 1            | Sat            | 2             | 13        | 4.3             | 2                                     |
| COMPETITIVE    | 148        | 0           | Mon     | 0            | none           | 0             | 3         | 1.0             | 0                                     |
| COMPETITIVE    | 148        | 0           | Wed     | 0            | none           | 0             | 3         | 1.0             | 0                                     |
| COMPETITIVE    | 148        | 0           | Sat     | 0            | none           | 0             | 3         | 1.0             | 0                                     |
| SYNTH-R1       | 148        | 0           | Mon     | 1            | Mon            | 2             | 13        | 4.3             | 2                                     |
| SYNTH-R1       | 148        | 0           | Wed     | 1            | Wed            | 2             | 13        | 4.3             | 2                                     |
| SYNTH-R1       | 148        | 0           | Sat     | 1            | Sat            | 2             | 13        | 4.3             | 2                                     |
| SYNTH-R2       | 148        | 0           | Mon     | 0            | none           | 0             | 3         | 1.0             | 0                                     |
| SYNTH-R2       | 148        | 0           | Wed     | 0            | none           | 0             | 3         | 1.0             | 0                                     |
| SYNTH-R2       | 148        | 0           | Sat     | 0            | none           | 0             | 3         | 1.0             | 0                                     |
| SYNTH-W2       | 148        | 0           | Mon     | 0            | none           | 0             | 3         | 1.0             | 0                                     |
| SYNTH-W2       | 148        | 0           | Wed     | 0            | none           | 0             | 3         | 1.0             | 0                                     |
| SYNTH-W2       | 148        | 0           | Sat     | 0            | none           | 0             | 3         | 1.0             | 0                                     |
| WEEKEND@5      | 150        | 0           | Mon     | 1            | Mon            | 2             | 11        | 3.7             | 2                                     |
| WEEKEND@5      | 150        | 0           | Wed     | 1            | Wed            | 2             | 11        | 3.7             | 2                                     |
| WEEKEND@5      | 150        | 0           | Sat     | 0            | none           | 0             | 3         | 1.0             | 0                                     |
| SYNTH-R1@5     | 150        | 0           | Mon     | 1            | Mon            | 2             | 11        | 3.7             | 2                                     |
| SYNTH-R1@5     | 150        | 0           | Wed     | 1            | Wed            | 2             | 11        | 3.7             | 2                                     |
| SYNTH-R1@5     | 150        | 0           | Sat     | 1            | Sat            | 2             | 11        | 3.7             | 2                                     |

## Sensitivity: HUGO-LITERAL caps (ladder 1-2 -> 1, 3-4 -> 2, 5+ -> cap; break loses pointsFor(streak); no rest)

### Season 30 days

| metric                       | HUGO cap3 | HUGO cap4 | HUGO cap5 | HUGO cap3 s>=1 | HUGO cap4 s>=1 | HUGO cap5 s>=1 |
| ---------------------------- | --------- | --------- | --------- | -------------- | -------------- | -------------- |
| pts: daily grinder 97%       | 75.0      | 96.8      | 118.5     | 74.9           | 96.6           | 118.4          |
| pts: consistent 6/7          | 35.0      | 38.2      | 41.4      | 34.2           | 37.4           | 40.6           |
| pts: weekday-only 5/7        | 24.5      | 24.5      | 24.5      | 23.9           | 23.9           | 23.9           |
| pts: good-but-flaky 80%      | 39.4      | 46.2      | 53.0      | 37.6           | 44.4           | 51.2           |
| pts: weekend warrior 2-3/wk  | 9.0       | 9.0       | 9.0       | 4.4            | 4.4            | 4.4            |
| pts: streaky bursts          | 44.7      | 55.0      | 65.2      | 44.7           | 55.0           | 65.2           |
| pts: latecomer (day 20, 90%) | 17.1      | 20.4      | 23.7      | 16.8           | 20.1           | 23.4           |
| pts: comeback (away d10-23)  | 23.9      | 27.7      | 31.5      | 23.2           | 27.0           | 30.7           |
| pts: casual 40%              | 11.6      | 11.7      | 11.8      | 5.6            | 5.7            | 5.8            |
| Kendall tau vs check-ins     | 0.77      | 0.72      | 0.70      | 0.74           | 0.69           | 0.67           |
| leader / median              | 2.89      | 3.40      | 3.82      | 2.96           | 3.48           | 3.92           |
| pts per check-in             | 1.69      | 1.99      | 2.28      | 1.60           | 1.90           | 2.19           |
| max single-day loss          | 3         | 4         | 5         | 3              | 4              | 5              |
| lost per member-season       | 5.04      | 6.38      | 7.72      | 6.69           | 8.03           | 9.37           |
| penalty to 0 per 1000        | 0.0       | 0.0       | 0.0       | 299.7          | 299.7          | 299.7          |
| 6/7 beats 80%                | 41%       | 37%       | 35%       | 45%            | 41%            | 37%            |
| 6/7 / 80%                    | 0.98      | 0.96      | 0.94      | 1.04           | 1.01           | 1.00           |

### Season 60 days

| metric                       | HUGO cap3 | HUGO cap4 | HUGO cap5 | HUGO cap3 s>=1 | HUGO cap4 s>=1 | HUGO cap5 s>=1 |
| ---------------------------- | --------- | --------- | --------- | -------------- | -------------- | -------------- |
| pts: daily grinder 97%       | 154.0     | 200.4     | 246.8     | 153.9          | 200.2          | 246.6          |
| pts: consistent 6/7          | 70.3      | 77.0      | 83.6      | 68.9           | 75.6           | 82.3           |
| pts: weekday-only 5/7        | 50.8      | 50.8      | 50.8      | 49.8           | 49.8           | 49.8           |
| pts: good-but-flaky 80%      | 81.2      | 96.0      | 110.9     | 77.6           | 92.5           | 107.3          |
| pts: weekend warrior 2-3/wk  | 18.0      | 18.0      | 18.0      | 8.9            | 8.9            | 8.9            |
| pts: streaky bursts          | 90.1      | 111.0     | 131.9     | 90.1           | 111.0          | 131.9          |
| pts: latecomer (day 20, 90%) | 77.8      | 97.2      | 116.5     | 77.1           | 96.4           | 115.7          |
| pts: comeback (away d10-23)  | 84.9      | 104.7     | 124.5     | 83.8           | 103.6          | 123.4          |
| pts: casual 40%              | 23.7      | 23.9      | 24.1      | 11.5           | 11.7           | 11.9           |
| Kendall tau vs check-ins     | 0.60      | 0.57      | 0.56      | 0.59           | 0.56           | 0.54           |
| leader / median              | 2.14      | 2.43      | 2.64      | 2.20           | 2.48           | 2.70           |
| pts per check-in             | 1.79      | 2.15      | 2.50      | 1.71           | 2.07           | 2.42           |
| max single-day loss          | 3         | 4         | 5         | 3              | 4              | 5              |
| lost per member-season       | 11.35     | 14.45     | 17.55     | 14.61          | 17.71          | 20.81          |
| penalty to 0 per 1000        | 0.0       | 0.0       | 0.0       | 304.7          | 304.7          | 304.7          |
| 6/7 beats 80%                | 28%       | 24%       | 21%       | 35%            | 28%            | 24%            |
| 6/7 / 80%                    | 0.91      | 0.86      | 0.83      | 0.95           | 0.89           | 0.85           |
| latecomer >= median d60      | 74%       | 82%       | 88%       | 75%            | 83%            | 88%            |

### Season 90 days

| metric                       | HUGO cap3 | HUGO cap4 | HUGO cap5 | HUGO cap3 s>=1 | HUGO cap4 s>=1 | HUGO cap5 s>=1 |
| ---------------------------- | --------- | --------- | --------- | -------------- | -------------- | -------------- |
| pts: daily grinder 97%       | 236.5     | 309.2     | 381.8     | 236.4          | 309.0          | 381.6          |
| pts: consistent 6/7          | 106.0     | 116.3     | 126.6     | 104.2          | 114.5          | 124.8          |
| pts: weekday-only 5/7        | 73.4      | 73.4      | 73.4      | 71.9           | 71.9           | 71.9           |
| pts: good-but-flaky 80%      | 122.7     | 145.7     | 168.6     | 117.6          | 140.6          | 163.5          |
| pts: weekend warrior 2-3/wk  | 28.2      | 28.2      | 28.2      | 14.2           | 14.2           | 14.2           |
| pts: streaky bursts          | 134.6     | 166.1     | 197.6     | 134.6          | 166.1          | 197.6          |
| pts: latecomer (day 20, 90%) | 138.3     | 173.6     | 208.8     | 137.1          | 172.3          | 207.6          |
| pts: comeback (away d10-23)  | 145.0     | 180.8     | 216.5     | 143.2          | 179.0          | 214.7          |
| pts: casual 40%              | 35.6      | 36.1      | 36.6      | 17.7           | 18.2           | 18.6           |
| Kendall tau vs check-ins     | 0.62      | 0.60      | 0.60      | 0.61           | 0.59           | 0.59           |
| leader / median              | 2.05      | 2.30      | 2.49      | 2.10           | 2.36           | 2.55           |
| pts per check-in             | 1.82      | 2.20      | 2.57      | 1.75           | 2.12           | 2.49           |
| max single-day loss          | 3         | 4         | 5         | 3              | 4              | 5              |
| lost per member-season       | 17.86     | 22.79     | 27.73     | 22.72          | 27.65          | 32.58          |
| penalty to 0 per 1000        | 0.0       | 0.0       | 0.0       | 331.1          | 331.1          | 331.1          |
| 6/7 beats 80%                | 25%       | 20%       | 16%       | 30%            | 23%            | 19%            |
| 6/7 / 80%                    | 0.89      | 0.83      | 0.79      | 0.92           | 0.86           | 0.81           |
| latecomer >= median d60      | 78%       | 86%       | 90%       | 80%            | 87%            | 89%            |
