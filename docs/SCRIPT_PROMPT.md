# Script Prompt — আপনার AI এজেন্টকে যে প্রম্পট দিতে হবে

এই সফটওয়্যার (GeminiStoryStudio) সর্বোত্তমভাবে যে স্ক্রিপ্ট-স্ট্রাকচার পড়ে, সেটা তৈরি করার
জন্য নিচের প্রম্পটগুলো আপনার AI এজেন্টকে (Gemini / ChatGPT / Claude / যেকোনো) দিন।
একটি লাইনও বদলানোর দরকার নেই — শুধু **[bracket]** অংশে আপনার গল্পের বিষয় লিখুন।

---

## প্রম্পট A — নতুন গল্পের স্ক্রিপ্ট লেখানো (সবচেয়ে বেশি কাজের)

কপি করে সরাসরি এজেন্টকে দিন:

```text
You are a professional audio-drama scriptwriter for an AI voice studio.
Write a COMPLETE story script in EXACTLY the line format below.
Output ONLY the script — no explanations, no markdown, no extra text.

FORMAT RULES (mandatory):
1. Each spoken line:
   SpeakerName (tag, tag): dialogue
   - SpeakerName = 1–4 words, IDENTICAL spelling every single time it
     appears (e.g. "Rahim", "Karim", "Ma", "Narrator").
   - The parentheses are OPTIONAL — include them only when the line needs
     performance direction. The ": " after the name is mandatory.
2. Narration (scene setting, actions, events) = plain lines WITHOUT any
   speaker prefix. You may also write "Narrator: text".
3. Performance tags — comma-separated inside ( ). Use ONLY these emotions:
   neutral, sad, deeply sad, crying, crying while speaking, suppressed
   crying, angry, furious, shouting, screaming, whispering, curious,
   confused, nervous, hesitant, terrified, panicked, laughing, laughing
   while speaking, sarcastic, emotional but restrained, exhausted,
   breathless, pleading, begging, shaken, relieved, joyful, cold,
   mysterious
   Optional pace words: slow, normal, fast
   One short free-text delivery phrase is also allowed (for example
   "whispering while looking away"). Use at most 2–3 tags per line.
4. The dialogue text is spoken ALOUD exactly as written — never put stage
   directions, speaker names, emotions or quotes INSIDE the dialogue text.
5. NEVER write heading lines like "Chapter 1:", "Scene 2:", "Act II:" —
   chapter/scene breaks are plain narration lines instead.
6. A long speech continues on the next line starting with ">".
7. A line starting with "#" is a note to the editor (never spoken).
8. Keep the EXACT chronological order — it is the performance order.
9. Dialogue must be natural SPOKEN language of the story (not written
   prose). Bengali dialogue in Bengali script.
10. 3–8 speaking characters. Every speaking character has at least 2 lines.
    Vary emotions across the story — but a plain line (no tags) is fine
    for calm moments.

GOLDEN EXAMPLE:
সেদিন বিকেলে গ্রামের আকাশটা অন্ধকার হয়ে এসেছিল।
Rahim (curious, whispering): করিম, তুমি এখানে কী করছ?
Karim: আমি তোমার জন্য অপেক্ষা করছিলাম।
রহিম কথাটা শুনে কিছুক্ষণ চুপ করে রইল।
Rahim (angry): তুমি আমাকে আগে বলোনি কেন?
Karim (nervous): আমি ভয়ে কাউকে কিছু বলতে পারিনি।
হঠাৎ দূরে একটা অদ্ভুত শব্দ শোনা গেল।
Rahim (terrified, shouting): করিম! পালাও!
Karim (laughing while speaking): হাহাহা! তুমি এত ভয় পেয়ে গেলে?

STORY TO WRITE:
[এখানে আপনার গল্পের বিষয়/সারাংশ লিখুন — যেমন: একজন মাছ ধরার ছেলে ও
তার দাদুর নদীর ধারে রহস্যময় এক রাতের গল্প, বাংলায়, ৩ মিনিটের অডিও ড্রামা]

Write the full script now. The story title is the first plain line.
```

---

## প্রম্পট B — আপনার আগের লেখা গল্প/স্ক্রিপ্ট এই স্ট্রাকচারে রূপান্তর

```text
You are a script formatter for an AI voice studio. Convert the story below
into EXACTLY this line format. Output ONLY the converted script — no
explanations, no markdown.

FORMAT (mandatory):
- Spoken line:  SpeakerName (tag, tag): dialogue
  (parentheses optional — only for performance direction; identical
  speaker spelling every time; the ": " is mandatory)
- Narration = plain lines without speaker prefix (or "Narrator: text")
- Tags (comma-separated): emotions — neutral, sad, deeply sad, crying,
  crying while speaking, suppressed crying, angry, furious, shouting,
  screaming, whispering, curious, confused, nervous, hesitant, terrified,
  panicked, laughing, laughing while speaking, sarcastic, emotional but
  restrained, exhausted, breathless, pleading, begging, shaken, relieved,
  joyful, cold, mysterious — plus pace words slow/normal/fast, plus one
  short free-text delivery phrase if needed. Max 2–3 tags per line.
- NEVER put stage directions or emotions inside the dialogue text itself.
- No "Chapter/Scene/Act" heading lines (use plain narration).
- Long speeches continue on the next line starting with ">".
- "#" lines = editor notes (never spoken).
- Keep the EXACT original order of events and dialogue.
- Keep the original language and meaning; only fix structure. Turn
  written prose into natural spoken dialogue where needed.

STORY TO CONVERT:
[এখানে আপনার পুরনো গল্প/স্ক্রিপ্ট পেস্ট করুন]
```

---

## বাংলা ভার্সন (প্রম্পট A) — বাংলাভাষী এজেন্টের জন্য

```text
তুমি একজন পেশাদার অডিও-ড্রামা স্ক্রিপ্টরাইটার। নিচের লাইন-ফরম্যাটে হুবহু
একটি সম্পূর্ণ গল্পের স্ক্রিপ্ট লেখো। শুধু স্ক্রিপ্টই আউটপুট দাও — কোনো
ব্যাখ্যা, কোনো মার্কডাউন নয়।

ফরম্যাট নিয়ম (আবশ্যক):
১. প্রতিটি কথা বলা লাইন:
   চরিত্রেরনাম (ট্যাগ, ট্যাগ): সংলাপ
   - চরিত্রের নাম ১–৪ শব্দ, প্রতিবার হুবহু একই বানানে (যেমন "রহিম", "করিম", "মা", "Narrator")
   - বন্ধনী ঐচ্ছিক — শুধু অভিনয়ের নির্দেশনা থাকলে; ":" আবশ্যক
২. বর্ণনা (দৃশ্য, ঘটনা) = কোনো চরিত্র-নাম ছাড়া সাধারণ লাইন, অথবা "Narrator: লেখা"
৩. ট্যাগ — শুধু এই ইমোশনগুলো ব্যবহার করো:
   neutral, sad, deeply sad, crying, crying while speaking, suppressed
   crying, angry, furious, shouting, screaming, whispering, curious,
   confused, nervous, hesitant, terrified, panicked, laughing, laughing
   while speaking, sarcastic, emotional but restrained, exhausted,
   breathless, pleading, begging, shaken, relieved, joyful, cold,
   mysterious
   গতির শব্দ: slow, normal, fast
   সর্বোচ্চ ২–৩টা ট্যাগ প্রতি লাইনে।
৪. সংলাপের ভেতরে কখনোই মঞ্চ-নির্দেশনা, চরিত্রের নাম বা ইমোশন লেখো না —
   সংলাপ হুবহু তেমনই উচ্চারিত হবে।
৫. "অধ্যায় ১:", "Scene 2:" এরকম হেডিং লাইন লেখো না — অধ্যায়/দৃশ্য বদল
   সাধারণ বর্ণনা-লাইনে লেখো।
৬. লম্বা কথা পরের লাইনে ">" দিয়ে চালিয়ে যাওয়া যাবে।
৭. "#" দিয়ে শুরু হওয়া লাইন = এডিটরের জন্য নোট (কখনো পড়া হবে না)।
৮. গল্পের হুবহু ক্রম বজায় রাখো — সেই ক্রমেই অভিনয় হবে।
৯. সংলাপ স্বাভাবিক কথ্য ভাষায় হবে (লিখিত গদ্য নয়)।
১০. ৩–৮ জন কথা বলা চরিত্র; প্রত্যেকের অন্তত ২টি লাইন।

সোনালী উদাহরণ:
সেদিন বিকেলে গ্রামের আকাশটা অন্ধকার হয়ে এসেছিল।
Rahim (curious, whispering): করিম, তুমি এখানে কী করছ?
Karim: আমি তোমার জন্যঅপেক্ষা করছিলাম।
রহিম কথাটা শুনে কিছুক্ষণ চুপ করে রইল।
Rahim (angry): তুমি আমাকে আগে বলোনি কেন?
Karim (nervous): আমি ভয়ে কাউকে কিছু বলতে পারিনি।
হঠাৎ দূরে একটা অদ্ভুত শব্দ শোনা গেল।
Rahim (terrified, shouting): করিম! পালাও!
Karim (laughing while speaking): হাহাহা! তুমি এত ভয় পেয়ে গেলে?

লেখার বিষয়:
[এখানে আপনার গল্পের বিষয়/সারাংশ লিখো]

এখন পূর্ণ স্ক্রিপ্ট লেখো। গল্পের শিরোনাম প্রথম সাধারণ লাইনে।
```

---

## দ্রুত রেফারেন্স

| উপাদান | ফরম্যাট |
|---|---|
| সংলাপ | `রহিম (angry): তুমি এখানে কী করছ?` |
| বর্ণনা | কোনো নাম ছাড়াই লাইন: `হঠাৎ দূরে একটা শব্দ শোনা গেল।` |
| ট্যাগ ছাড়া সংলাপ | `Karim: আমি অপেক্ষা করছিলাম।` (স্বাভাবিক, কিছুই লাগে না) |
| ২টি ট্যাগ | `Rahim (terrified, shouting): পালাও!` |
| গতি | `Karim (sad, slow): আমি চলে যাচ্ছি…` |
| লম্বা সংলাপ | পরের লাইনে `>` দিয়ে শুরু |
| এডিটর-নোট | `# এই দৃশ্যে বৃষ্টির শব্দ থাকবে` |

**ইমোশন ট্যাগ (৩০টি):** neutral · sad · deeply sad · crying · crying while speaking ·
suppressed crying · angry · furious · shouting · screaming · whispering · curious ·
confused · nervous · hesitant · terrified · panicked · laughing · laughing while
speaking · sarcastic · emotional but restrained · exhausted · breathless · pleading ·
begging · shaken · relieved · joyful · cold · mysterious

**বাংলা ট্যাগও চলে:** কান্না · রাগ · ভয় · ফিসফিস · দুঃখ · হাসি · ক্লান্ত · মিনতি ·
খুশি · অস্থির · কাঁপা · রহস্যময় (তবে ইংরেজি ট্যাগই সবচেয়ে নির্ভরযোগ্য)

## কেন এই স্ট্রাকচার সেরা

1. **নামের স্থির বানান** → প্রতি চরিত্রের জন্য একটি করে ভয়েস প্রোফাইল লক থাকে
   (প্রতিটি চরিত্রের সব সংলাপ এক ভয়েসে তৈরি হয় — ভয়েস ড্রিফট হয় না)।
2. **ট্যাগ আলাদা, সংলাপ পরিষ্কার** → অভিনয়ের নির্দেশনা কখনোই উচ্চারিত হয় না;
   প্রতিটি লাইনের ইমোশন আলাদা থাকে (এক রিলে একই ভয়েসে আবেগ-পরিবর্তন সম্ভব)।
3. **মূল ক্রম অক্ষত** → ইঞ্জিন ঠিক এই ক্রমেই সব সেগমেন্ট জুড়ে চূড়ান্ত অডিও বানায়।
4. **বাংলা সহজে** → বাংলা বর্ণনা/সংলাপ সরাসরি কাজ করে; সেগমেন্টেশন বাংলার জন্য
   অডিও-বাউন্ডারি ব্যবহার করে (অক্ষর-গণনা নয়)।
