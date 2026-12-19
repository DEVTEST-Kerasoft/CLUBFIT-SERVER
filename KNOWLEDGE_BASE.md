# CLUBFIT Bot Knowledge Base: Brief

**App version:** CLUBFIT Bot (member portal 2.9.0) · **Prepared:** 23 Nov 2026 · **Entries:** 2,053

## 1. What this is

CLUBFIT Bot is the AI fitness coach in the member portal. Before it ever calls an AI service, it looks for the answer in a built-in knowledge base of **2,053 ready-written answers** on workouts, exercise form, injuries, nutrition basics and supplements. A confident match is answered instantly and for free. The AI service is only used when no stored answer fits, which keeps cost down and keeps answers consistent.

The knowledge base lives in plain text files in `server/services/fitbot/knowledge/`, so a coach, physio or dietitian can read and correct it without touching application logic.

## 2. At a glance

| Area | Answers | Built from | Each source item gives |
|---|---:|---|---|
| Exercises | 714 | 102 exercises | 7 answers: how to do it, common mistakes, muscles worked, alternatives, easier/harder versions, sets and reps, safety tips |
| Foods | 480 | 120 foods | 4 answers: calories and macros, for fat loss, for muscle gain, how to fit it into a diet |
| Injuries and health conditions | 222 | 37 topics | 6 answers: what it is, what to do now, what to avoid, recovery, when to see a doctor and which specialist, prevention |
| Supplements | 104 | 26 supplements | 4 answers: what it is and whether it works, how it is commonly used, safety, whether you need it |
| Stretches | 72 | 24 stretches | 3 answers: how to do it, benefits, hold time and timing |
| Muscle groups | 70 | 14 muscle groups | 5 answers: best exercises, how often and how many sets, home workout, tips to grow it, stretches |
| Workout plans | 53 | generated | Gym plans by goal, level and days per week; home plans; 7-day schedules |
| Hand-written Q&A | 338 | written one by one | One answer each, with several ways of asking the same question |
| **Total** | **2,053** | | |

Besides stored answers, CLUBFIT Bot calculates **BMI, maintenance calories, protein target, one-rep max, heart-rate zones** and the **calories of a described meal** ("2 rotis and dal") directly from the person's numbers. These are computed, not stored, and are not counted above.

## 3. Coverage

### 3.1 Exercises (102)
- **Legs and glutes (23):** Barbell Back Squat, Front Squat, Goblet Squat, Bulgarian Split Squat, Walking Lunge, Reverse Lunge, Step-Up, Leg Press, Leg Extension, Leg Curl, Romanian Deadlift, Conventional Deadlift, Sumo Deadlift, Hip Thrust, Glute Bridge, Standing Calf Raise, Seated Calf Raise, Wall Sit, Box Jump, Kettlebell Swing, Hack Squat, Good Morning, Squat Jump
- **Chest (9):** Barbell Bench Press, Dumbbell Bench Press, Incline Dumbbell Press, Decline Bench Press, Push-Up, Chest Fly, Cable Crossover, Machine Chest Press, Dips
- **Back (13):** Pull-Up, Chin-Up, Lat Pulldown, Barbell Row, Dumbbell One-Arm Row, Seated Cable Row, T-Bar Row, Face Pull, Inverted Row, Back Extension, Straight-Arm Pulldown, Barbell Shrug, Superman
- **Shoulders (7):** Barbell Overhead Press, Dumbbell Shoulder Press, Lateral Raise, Front Raise, Rear Delt Fly, Arnold Press, Pike Push-Up
- **Arms (11):** Barbell Curl, Dumbbell Curl, Hammer Curl, Preacher Curl, Triceps Pushdown, Overhead Triceps Extension, Skull Crusher, Close-Grip Bench Press, Bench Dip, Diamond Push-Up, Wrist Curl
- **Core (16):** Plank, Side Plank, Crunch, Bicycle Crunch, Lying Leg Raise, Hanging Knee Raise, Russian Twist, Dead Bug, Bird Dog, Mountain Climber, Ab Wheel Rollout, Cable Woodchop, Sit-Up, Hollow Hold, Pallof Press, Flutter Kicks
- **Full body (4):** Burpee, Farmer's Carry, Thruster, Bear Crawl
- **Cardio and conditioning (9):** Jumping Jack, High Knees, Jump Rope, Running, Brisk Walking, Cycling, Rowing Machine, Stair Climber, Battle Ropes
- **Mobility and warm-up (10):** Cat-Cow, World's Greatest Stretch, Hip 90/90, Band Pull-Apart, Arm Circles, Clamshell, Thoracic Rotation, Ankle Mobility Drill, Deep Squat Hold, Shoulder Pass-Through

### 3.2 Foods (120)
Indian staples and common gym foods, with typical portions (roti, katori, glass, piece) and approximate calories, protein, carbs and fat: Roti (chapati), Phulka (no oil), Plain Paratha, White Rice (cooked), Brown Rice (cooked), Poha, Upma, Idli, Plain Dosa, Masala Dosa, Oats (cooked with water), Daliya (broken wheat), White Bread, Whole Wheat Bread, Quinoa (cooked), Sweet Potato (boiled), Potato (boiled), Sweet Corn (boiled), Pasta (cooked), Besan Chilla, Moong Dal Chilla, Muesli, Corn Flakes, Boiled Egg, Egg White, Omelette (2 eggs), Egg Bhurji, Chicken Breast (cooked), Chicken Thigh (cooked), Chicken Curry, Fish Curry, Salmon (baked), Tuna (canned in water), Prawns (cooked), Mutton Curry, Paneer, Tofu (firm), Soya Chunks, Curd (dahi), Greek Yogurt (plain), Toned Milk, Full-Cream Milk, Buttermilk (chaas), Sweet Lassi, Whey Protein, Cheese Slice, Moong (boiled), Chana (boiled black chickpeas), Chole, Rajma, Dal (cooked), Sambar, Khichdi, Sattu Drink, Roasted Peanuts, Peanut Butter, Almonds, Walnuts, Cashews, Chia Seeds, Flax Seeds, Pumpkin Seeds, Makhana (roasted), Banana, Apple, Orange, Papaya, Watermelon, Mango, Grapes, Pomegranate, Guava, Pear, Pineapple, Dates, Palak Sabzi, Broccoli (steamed), Cucumber, Tomato, Carrot, Cauliflower Sabzi, Bhindi Sabzi, Lauki Sabzi, Mixed Vegetable Sabzi, Mushrooms (cooked), Green Salad, Avocado, Ghee, Butter, Cooking Oil, Coconut Water, Black Coffee, Green Tea, Masala Chai (with milk and sugar), Sugar, Jaggery, Honey, Protein Bar, Samosa, Pakora (bhajiya), Pizza, Burger, French Fries, Chicken Biryani, Butter Chicken, Naan, Chips (packet), Dark Chocolate, Ice Cream, Cola (soft drink), Packaged Fruit Juice, Gulab Jamun, Jalebi, Vada Pav, Pav Bhaji, Chole Bhature, Rasgulla, Peanut Chikki, Puffed Rice (murmura), Bhel Puri.

### 3.3 Injuries and health conditions (37)
- **Lower Back Strain**: see an orthopaedic or spine specialist, or a physiotherapist
- **Sciatica**: see an orthopaedic or spine specialist, or a neurologist
- **Slipped (Herniated) Disc**: see an orthopaedic or spine specialist, or a neurologist
- **Runner's Knee (Patellofemoral Pain)**: see an orthopaedic or sports-medicine doctor, or a physiotherapist
- **Meniscus Tear**: see an orthopaedic or sports-medicine doctor
- **Knee Ligament Sprain (ACL, MCL)**: see an orthopaedic or sports-medicine doctor
- **IT Band Syndrome**: see an orthopaedic or sports-medicine doctor, or a physiotherapist
- **Shin Splints**: see an orthopaedic or sports-medicine doctor, or a physiotherapist
- **Achilles Tendon Pain**: see an orthopaedic or sports-medicine doctor, or a physiotherapist
- **Plantar Fasciitis**: see an orthopaedic foot and ankle specialist, a sports-medicine doctor or a podiatrist
- **Ankle Sprain**: see an orthopaedic or sports-medicine doctor, or a physiotherapist
- **Hamstring Strain**: see an orthopaedic or sports-medicine doctor, or a physiotherapist
- **Groin Strain**: see an orthopaedic or sports-medicine doctor, or a physiotherapist
- **Hip Flexor Strain and Hip Pain**: see an orthopaedic or sports-medicine doctor, or a physiotherapist
- **Shoulder Impingement**: see an orthopaedic or sports-medicine doctor (shoulder), or a physiotherapist
- **Shoulder Instability (Dislocation)**: see an orthopaedic or sports-medicine doctor
- **Tennis Elbow**: see an orthopaedic or sports-medicine doctor, or a physiotherapist
- **Golfer's Elbow**: see an orthopaedic or sports-medicine doctor, or a physiotherapist
- **Wrist Pain**: see an orthopaedic hand specialist or a sports-medicine doctor
- **Carpal Tunnel Symptoms**: see a hand specialist or a neurologist
- **Neck Pain**: see an orthopaedic or spine specialist, or a physiotherapist
- **Upper Back and Trap Tightness**: see a physiotherapist, or an orthopaedic doctor if pain persists
- **Pectoral Strain**: see an orthopaedic or sports-medicine doctor
- **Biceps Tendon Pain**: see an orthopaedic or sports-medicine doctor, or a physiotherapist
- **Muscle Cramps**: see a general physician if cramps are frequent or severe
- **Muscle Soreness (DOMS)**: see a general physician only if the pain is severe or unusual
- **Rhabdomyolysis (Dangerous Muscle Breakdown)**: see an emergency doctor immediately; later a nephrologist
- **Inguinal Hernia**: see a general surgeon
- **Diastasis Recti**: see a gynaecologist and a pelvic-floor physiotherapist
- **Stress Fracture**: see an orthopaedic or sports-medicine doctor
- **Overuse Tendon Pain (Tendinopathy)**: see an orthopaedic or sports-medicine doctor, or a physiotherapist
- **Dizziness or Fainting During Exercise**: see a general physician, or a cardiologist if it involves the heart
- **High Blood Pressure and Exercise**: see a cardiologist or physician
- **Asthma and Exercise**: see a pulmonologist or physician
- **Diabetes and Exercise**: see an endocrinologist or diabetologist
- **Heat Exhaustion and Overheating**: see an emergency doctor if severe; otherwise a general physician
- **Exercise During Pregnancy**: see your gynaecologist or obstetrician

### 3.4 Supplements (26)
Whey Protein, Casein Protein, Creatine Monohydrate, BCAAs, EAAs, Pre-Workout, Caffeine, Multivitamin, Omega-3 (Fish Oil), Vitamin D, Magnesium, Zinc, Glutamine, Beta-Alanine, Citrulline, Ashwagandha, Collagen, Electrolytes (ORS), Mass Gainer, Protein Bars, Fat Burners, Iron, Vitamin B12, Turmeric (Curcumin), Probiotics, Steroids and SARMs.

### 3.5 Stretches (24) and muscle groups (14)
- **Stretches:** Hamstring Stretch, Standing Quad Stretch, Calf Stretch, Kneeling Hip Flexor Stretch, Pigeon Pose, Figure-4 Stretch, Butterfly Stretch, Child's Pose, Cobra Stretch, Doorway Chest Stretch, Cross-Body Shoulder Stretch, Overhead Triceps Stretch, Wall Biceps Stretch, Neck Side Stretch, Upper Trap Stretch, Thread the Needle, Seated Spinal Twist, Forearm Flexor Stretch, Forearm Extensor Stretch, Standing IT Band Stretch, Knee-to-Chest Stretch, Standing Side Bend, Lat Hang Stretch, Frog Stretch.
- **Muscle groups:** Chest, Back, Lats, Shoulders, Biceps, Triceps, Forearms, Quads, Hamstrings, Glutes, Calves, Abs and Core, Lower Back, Traps.

### 3.6 Workout plans (53)
- Gym plans for **4 goals** (muscle gain, strength, fat loss, general fitness) × **3 levels** (beginner, intermediate, advanced) × **3, 4 or 5 days a week** = 36 plans, plus a training overview per goal.
- No-equipment **home plans**: 3 levels × 3, 4 or 5 days = 9 plans, plus an overview.
- **7-day schedules** for each level.

### 3.7 Hand-written Q&A (338)
- **Training and programming:** 162
- **Nutrition basics:** 89
- **Exercise technique:** 25
- **Health and body:** 34
- **Fitness myths:** 13
- **Lifestyle:** 10
- **Safety:** 5

The full list of questions is in Appendix A.

## 4. How answers are shown

- Answers are short, written for a phone screen, and use bullets and numbered steps.
- **Every injury or health answer ends with a standard footer** saying CLUBFIT Bot is an AI and not a doctor, and naming the kind of specialist to see for that body part or condition (for example an orthopaedic or sports-medicine doctor, physiotherapist, cardiologist, endocrinologist or gynaecologist). The footer is added by code, so it cannot be forgotten in an individual answer.
- **Diet and supplement answers** carry a nudge to speak to the gym trainer or a registered dietitian. Plain food lookups show it from the third diet question in a conversation.
- Nutrition values are labelled approximate.

## 5. What is deliberately left out

The knowledge base, and CLUBFIT Bot as a whole, will not:
- **Diagnose** an injury or condition.
- Give **doses, cycles or sourcing** for steroids, SARMs or prescription drugs.
- Write **personalised meal plans or diet charts**, or **diets for medical conditions** (diabetes, kidney disease, thyroid, PCOS, pregnancy, allergies). These are redirected to the trainer, a dietitian or a doctor.
- Recommend **crash diets, extreme fasting or very low calorie intake**. Questions about very low calorie diets get a safety answer, and requests to eat roughly 800 kcal a day or less, to lose many kilos in a week, to purge or to starve are declined and referred to a doctor and dietitian.
- Answer **anything outside fitness** (coding, politics, finance, entertainment and so on).

Safety wording is caught before any lookup. **Emergencies** (chest pain, fainting, trouble breathing, dark brown urine after hard exercise) get "stop and get medical help now" with India's emergency number, 112. **Urgent injuries** (a pop or snap with swelling, unable to bear weight, a joint out of place, numbness in the groin) are told to be examined the same day. Messages about self-harm get a caring reply with a helpline.

## 6. Accuracy and known limits

- **Not yet professionally reviewed.** All content was written by an AI to be conservative and general. Before launch it should be reviewed by a qualified coach, physiotherapist and dietitian (see section 7).
- **Nutrition values are estimates** (typical home or restaurant portions, rounded). Real values vary with recipe, oil and portion.
- **India-focused:** foods, portion units (katori), the emergency number (112) and the helpline text. The helpline is configurable.
- **Coverage on unseen questions.** On 61 realistic, differently-worded test questions that the knowledge base was not written for, **46 (75%) were answered without the AI service** (44 from the knowledge base, 1 calculator, 1 safety reply) and 15 went to the AI. Real traffic will differ, and the share will rise as gaps are filled.
- **Wrong-answer protection.** The matcher answers from the knowledge base only when confident. Comparisons ("squat vs leg press"), brand or price questions, symptom questions and anything mentioning personal numbers are routed to the AI (with the closest stored answer supplied as reference) rather than risk a plausible but wrong stored answer.
- **Follow-ups** ("what about for beginners?") go to the AI, which sees the conversation, rather than a stored answer that ignores context.

## 7. Suggested review checklist

| Reviewer | Files in `server/services/fitbot/knowledge/` | Check |
|---|---|---|
| Physiotherapist or sports-medicine doctor | `injuries.js` | Advice is conservative, red flags are complete, the specialist suggested is right |
| Registered dietitian | `foods.js`, `general.nutrition.js`, `supplements.js` | Calories and macros, diet advice, supplement ranges and safety notes |
| Strength and conditioning coach | `ex.lower.js`, `ex.upper.js`, `ex.core.js`, `plans.js`, `muscles.js`, `general.training.js` | Form cues, mistakes, sets and reps, plan structure |
| Mobility or yoga instructor | `stretches.js`, mobility rows in `ex.core.js` | Steps and hold times |

## 8. Keeping it up to date

Each file has a header comment describing its format. In short:
- **Exercises, foods, injuries, supplements, stretches, muscle groups:** one item per line with `|`-separated fields. The system expands each line into all of its answers.
- **Hand-written Q&A:** `Q: main question ~ other way to ask ~ another way`, then `A: answer`.
- **Workout plans:** edit the day templates in `plans.js`.

After any edit run `npm run test:fitbot` in the `server` folder. It checks that nothing is broken, that safety and scope rules still hold, that every quick-start suggestion is answered from the knowledge base, and that the total stays at 2,000 or more. When a member's question is answered wrongly or goes to the AI unnecessarily, add it as a test case and fix the entry.

## Appendix A: hand-written questions (338)

<details><summary>Training and programming (162)</summary>

- What is progressive overload?
- How many reps should I do to build muscle?
- How many reps for strength?
- How many reps for endurance or toning?
- How many sets per muscle per week?
- How often should I train each muscle?
- How many days a week should I work out?
- How long should a workout last?
- How long should I rest between sets?
- Should I train to failure?
- What is RPE or RIR?
- What does tempo mean in lifting?
- Compound or isolation exercises, which are better?
- Are machines or free weights better?
- How should I warm up before lifting?
- What are warm-up sets?
- How should I cool down after a workout?
- Should I stretch before or after a workout?
- What is the difference between static and dynamic stretching?
- What is a superset?
- What is a drop set?
- What is circuit training?
- Full body workouts or split routines?
- What is a push pull legs split?
- What is an upper lower split?
- Is the bro split effective?
- What is a good beginner workout routine?
- How should a beginner start going to the gym?
- What should I do in my first week at the gym?
- How long does it take to see results?
- Why am I not making progress?
- How do I break a plateau?
- What is a deload week?
- What is periodization?
- What is the mind-muscle connection?
- How fast should I lift the weight?
- Should I use a full range of motion?
- Do I need a lifting belt?
- Should I use lifting straps?
- Are wrist wraps or knee sleeves useful?
- Do I need special lifting shoes?
- When should I use a spotter?
- How do I choose the right weight?
- How can I increase my bench press?
- How can I increase my squat?
- How can I increase my deadlift?
- How do I get my first pull-up?
- How can I do more push-ups?
- How do I get bigger arms?
- How do I lose belly fat?
- Can I do spot reduction?
- What is the difference between weight loss and fat loss?
- Is cardio or weights better for fat loss?
- Is fasted cardio better for fat loss?
- What is the best cardio for fat loss?
- HIIT or steady-state cardio?
- How long should I do cardio?
- How many steps should I walk a day?
- What is NEAT?
- How can I improve my stamina?
- How do I start running?
- How can I train for a 5K?
- Is cycling or running better?
- Is swimming a good workout?
- What are the benefits of yoga?
- Is pilates good for core strength?
- How can I improve flexibility?
- How long should I hold a stretch?
- Does foam rolling help?
- What are the best recovery tips?
- How does sleep affect muscle growth and fat loss?
- How many rest days do I need?
- What are the signs of overtraining?
- What is active recovery?
- Do ice baths, saunas or massage help?
- Can I work out twice a day?
- Is morning or evening better for workouts?
- Should I work out on an empty stomach?
- Can I work out when I'm sick?
- Can I exercise during my period?
- Will lifting weights make women bulky?
- How should women strength train?
- Is the gym safe for teenagers?
- Is strength training good for older adults?
- Can I build muscle at home without equipment?
- Home workout or gym?
- What can I do with only dumbbells?
- Are resistance bands effective?
- What is calisthenics?
- How do I get visible abs?
- How often should I train abs?
- How can I improve my posture?
- What exercises can I do with a desk job?
- How do I improve balance?
- What are plyometric exercises?
- Is kettlebell training worth it?
- What is the difference between powerlifting and bodybuilding?
- How should I track my progress?
- Should I keep a workout log?
- How accurate is BMI?
- What waist size is healthy?
- What is a good resting heart rate?
- How long can I skip the gym before losing progress?
- Should I do cardio before or after weights?
- What are the natural limits of muscle gain?
- Do genetics matter in fitness?
- I'm a hardgainer, how do I gain weight?
- What is body recomposition?
- What is bulking?
- What is cutting?
- What is the minimum effective workout?
- I feel nervous going to the gym. What should I do?
- How do I stay motivated?
- What is good gym etiquette?
- How do I find a good trainer?
- What should I wear to the gym?
- Does music help when working out?
- Is it okay to workout every day?
- What are the best exercises for beginners?
- What are the best exercises for fat loss?
- How do I build bigger legs?
- How do I build a bigger back?
- How do I build bigger shoulders?
- What is a good 20 minute workout?
- How often should I change my workout routine?
- What are compound exercises?
- What are isolation exercises?
- How many exercises per workout?
- Should I train legs if I only care about upper body?
- What is the best time to take protein?
- What is the difference between strength and hypertrophy training?
- How do I know if I'm lifting too heavy?
- Is it normal to be weaker on one side?
- How do I stop losing motivation after a few weeks?
- Is walking enough exercise?
- Can I do cardio and weights on the same day?
- What is a good warm-up for leg day?
- What is a good warm-up for upper body day?
- How can I make my workouts more efficient?
- How do I train around a busy schedule?
- Squats or leg press, which is better?
- Dumbbells or barbell, which is better?
- What is the difference between a deadlift and a Romanian deadlift?
- Bench press or push-ups?
- Pull-ups or lat pulldowns?
- Front squat or back squat?
- Sumo or conventional deadlift?
- Flat bench or incline bench?
- Whey or casein protein?
- Whey concentrate or isolate?
- Is creatine better than protein powder?
- Can I take creatine and whey together?
- Is walking or running better for weight loss?
- Is jump rope better than running?
- Squats or lunges?
- Barbell curl or dumbbell curl?
- Is egg or chicken better for protein?
- How do I lose love handles, arm fat or thigh fat?
- How long does it take to see abs?
- Can girls do deadlifts?
- How can I lose fat and gain muscle at the same time?
- How do I hit my protein goal as a vegetarian?

</details>

<details><summary>Nutrition basics (89)</summary>

- How much protein do I need per day?
- What are the best protein sources?
- How can vegetarians get enough protein?
- Can vegans build muscle?
- What is a calorie deficit?
- How many calories should I eat to lose weight?
- How many calories should I eat to gain muscle?
- How fast should I lose weight?
- What are macros?
- How many carbs do I need?
- How much fat should I eat?
- Are carbs bad for weight loss?
- What should I eat before a workout?
- What should I eat after a workout?
- Do I need to eat immediately after a workout?
- How many meals should I eat a day?
- How much protein per meal?
- How much water should I drink?
- Do I need electrolytes?
- Is intermittent fasting good for weight loss?
- Is the keto diet good?
- Is skipping breakfast bad?
- Is eating at night bad for weight loss?
- What are healthy snacks?
- Roti or rice, which is better?
- Is ghee healthy?
- Are eggs healthy?
- Is whole milk or toned milk better?
- Is soy safe for men?
- How do I read nutrition labels?
- Is sugar bad?
- Are artificial sweeteners safe?
- How much caffeine is okay?
- Does alcohol affect muscle growth?
- Should I have a cheat meal?
- What is a refeed day?
- Does metabolism slow down when I diet?
- How do I eat out while losing weight?
- What is the best Indian diet for weight loss?
- How should I measure portion sizes?
- Is calorie counting accurate?
- How can I eat high protein on a budget?
- How do I meal prep?
- Is fruit bad because of sugar?
- Is fruit juice healthy?
- What is the glycemic index?
- Why is fibre important?
- How do I stop bloating?
- What should I eat for energy?
- Is it okay to eat rice at night?
- What is a healthy breakfast for fitness?
- What are some healthy dinner ideas?
- How do I gain weight healthily?
- How much weight can I lose in a month?
- What should I eat to lose weight fast?
- Does eating more often speed up metabolism?
- Do detox diets or juice cleanses work?
- Is coconut water good after a workout?
- Is paneer or chicken better for protein?
- How can I increase my appetite?
- What should I eat when I have no time to cook?
- Should I take a multivitamin?
- Is vitamin D important?
- Do I need B12 if I'm vegetarian?
- What does a balanced plate look like?
- Are millets good for weight loss?
- Is sprouts a good protein source?
- Is peanut butter good for muscle gain?
- Can I eat out and still gain muscle?
- I have diabetes, what diet should I follow?
- What should I eat for PCOS or thyroid issues?
- What diet should I follow for kidney or heart problems?
- Is it safe to eat 1000 calories a day?
- What diet should I follow during pregnancy?
- What should kids or teenagers eat for sports?
- Can you create a diet plan for me?
- What should I drink during a workout?
- How much protein is in an egg?
- How do I calculate maintenance calories?
- Is it okay to eat before bed?
- What is a protein-rich Indian vegetarian dinner?
- What can I eat instead of junk food cravings?
- How do I avoid overeating?
- Is whey protein safe?
- How much creatine should I take?
- What is a good snack before a workout?
- Is rice or roti better after a workout?
- What should I eat before and after my workout?
- How many calories should I eat?

</details>

<details><summary>Exercise technique (25)</summary>

- How should I breathe during lifts?
- How do I brace my core?
- What is a hip hinge?
- Should my knees go past my toes in a squat?
- How deep should I squat?
- How wide should my squat stance be?
- Why do my knees cave in when I squat?
- Why do my heels lift when I squat?
- What is butt wink?
- How wide should my bench press grip be?
- Should I arch my back when I bench press?
- What grip is best for pull-ups?
- How do I keep my back neutral?
- How do I improve grip strength?
- What are negative reps?
- Are cheat reps okay?
- Is the Smith machine good?
- Are cables better than dumbbells?
- Is lifting heavy or light better?
- How do I do partial reps properly?
- Why isn't my chest growing?
- Why do my forearms tire before my back on pulling exercises?
- Why does my lower back hurt after deadlifts?
- What is the difference between muscle soreness and pain?
- When should I stop an exercise?

</details>

<details><summary>Health and body (34)</summary>

- What is a healthy body fat percentage?
- How can I measure body fat?
- How do I calculate my maximum heart rate?
- What are heart rate zones?
- What is VO2 max?
- How can I tell if I'm hydrated?
- What causes a side stitch while running?
- Why do I get a headache after working out?
- Why do I feel nauseous after a workout?
- Is it normal for my joints to crack?
- Does muscle weigh more than fat?
- Why does my weight fluctuate daily?
- How many calories do I burn in a workout?
- What is the afterburn effect?
- Does stress affect fitness?
- Can too much exercise stop periods?
- Are flat feet a problem for lifting?
- Is exercise good for mental health?
- Should I get a health check before starting exercise?
- Is it safe to exercise after 40 or 50?
- Can I exercise with arthritis?
- Can I exercise with osteoporosis?
- Can I exercise after surgery?
- Do medications affect exercise?
- What should I do if I feel dizzy after exercise?
- What is the best way to recover from a hard leg day?
- How much sleep do I need?
- Is exercising in the heat safe?
- Do I need rest between cardio sessions?
- Why do I feel weak after starting a diet?
- How can I improve my sleep for better recovery?
- Can I exercise if I have a cold?
- Why is my heart rate high during exercise?
- Is soreness necessary for growth?

</details>

<details><summary>Fitness myths (13)</summary>

- Does muscle turn into fat when you stop working out?
- Does sweating more mean burning more fat?
- Is no pain no gain true?
- Does lifting weights stunt growth in teens?
- Do crunches flatten the stomach?
- Do carbs after 6 pm make you fat?
- Does eating more protein always give faster results?
- Does stretching prevent injuries?
- Does cardio kill gains?
- Do I need to eat less and exercise more to lose weight?
- Do waist trimmers, sweat belts or body wraps burn fat?
- Does lemon water burn fat?
- Are fat burners worth it?

</details>

<details><summary>Lifestyle (10)</summary>

- How do I workout while travelling?
- How do I restart after a long break?
- How do I return to working out after an illness?
- How should I train while fasting for religious reasons?
- How should I train during festivals or holidays?
- I work night shifts. How do I schedule workouts?
- Is a gym membership worth it?
- How do I stay hygienic at the gym?
- Can exercise increase my height?
- How do I work out in a crowded gym?

</details>

<details><summary>Safety (5)</summary>

- How can I prevent workout injuries?
- When should I see a doctor about an exercise injury?
- Is it safe to lift alone?
- How do I use gym machines safely?
- What is the safest way to start lifting heavy?

</details>

## Appendix B: sample answers as members see them

**Exercise ("How do I do a proper squat?")**

> **Barbell Back Squat: how to do it**
> You'll need: barbell + squat rack.
> 1. Set the bar on your upper traps (not your neck) with hands just outside your shoulders
> 2. Unrack, step back and set your feet shoulder-width with toes slightly out
> 3. Take a big breath and brace your core as if about to be punched
> 4. Sit your hips back and down while your knees track over your toes
> 5. Descend until your thighs are at least parallel if your mobility allows
> 6. Drive through your whole foot and stand tall with your chest up

**Injury ("Which doctor should I see for sciatica?")**

> **Sciatica: when to see a doctor**
> **See a doctor promptly if you notice:**
> - Leg weakness or foot drop
> - Numbness in the groin area
> - Loss of bladder or bowel control
> - Pain that is severe or getting worse
> - Symptoms in both legs
> **Who to see:** an orthopaedic or spine specialist, or a neurologist.
> 
> ⚠️ I'm an AI fitness assistant, not a doctor, and I can't diagnose injuries. If pain is sharp, follows a fall or twist, comes with swelling, numbness or weakness, or doesn't settle in a week or two, please see a neurologist or orthopaedic/spine specialist or an orthopaedic/spine specialist, physiatrist or physiotherapist.

**Food ("Is paneer good for weight loss?")**

> **Paneer: for fat loss**
> Calorie-dense. Fine in measured portions, but account for it in the rest of your day.
> 100 g: about **290 kcal**, protein 18 g, carbs 3 g, fat 22 g.
> A vegetarian protein staple but also high in fat. Use 50 to 100 g portions and prefer grilled or bhurji over heavy gravies.
