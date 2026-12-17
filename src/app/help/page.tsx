import { card } from "../ui";

const code = "rounded-lg bg-slate-950 p-3 font-mono text-xs leading-relaxed text-slate-200 whitespace-pre-wrap";

export default function HelpPage() {
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <section className={`${card} space-y-4 text-sm text-slate-300`}>
        <h1 className="text-xl font-bold text-white">How to use</h1>
        <ol className="list-decimal space-y-1 pl-5">
          <li>Open <strong>Settings</strong> and connect your free Gemini API key.</li>
          <li>On <strong>Stories</strong>, write or open a script and press <em>Create story</em>.</li>
          <li>Check the voices on the <strong>Voices</strong> page (▶ plays a preview).</li>
          <li>Open the story, press <em>Generate audio</em>, then <em>Download WAV</em>.</li>
        </ol>
        <h2 className="font-semibold text-white">Script format</h2>
        <pre className={code}>{`The lighthouse stood alone against the storm.
Mara (nervously): Did you hear that?
Tobias: It's only the wind, Mara.
Mara (whispering): The wind doesn't knock.`}</pre>
        <ul className="list-disc space-y-1 pl-5">
          <li><code>Name: text</code> – that character speaks.</li>
          <li><code>Name (how): text</code> – the part in brackets is the delivery (whispering, angry…).</li>
          <li>A line without a name is read by the Narrator.</li>
          <li>Lines starting with <code>#</code> or <code>//</code> are notes and are not spoken.</li>
          <li>“Chapter 1: …” and “Scene 2: …” are narrated, not treated as characters.</li>
          <li>Names can be in any language.</li>
        </ul>
        <h2 className="font-semibold text-white">Good to know</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>Edit a story and only the changed parts are generated again.</li>
          <li>With the default model you can add sounds: <code>&lt;laugh&gt; &lt;sigh&gt; &lt;breath&gt; &lt;short pause&gt; &lt;long pause&gt;</code></li>
          <li>Free keys have low limits. The app waits and retries by itself; finished parts are never lost.</li>
          <li>Rate-limit or quota messages? Wait a minute and press Generate again.</li>
        </ul>
      </section>
      <section className={`${card} space-y-4 text-sm text-slate-300`}>
        <h2 className="text-xl font-bold text-white">🇧🇩 বাংলায় গাইড</h2>
        <p>একটি লেখা থেকে অনেক চরিত্রের কণ্ঠে সম্পূর্ণ অডিও গল্প তৈরি করুন – প্রতিটি চরিত্রের জন্য আলাদা Gemini ভয়েস।</p>
        <ol className="list-decimal space-y-1 pl-5">
          <li><strong>Settings</strong>-এ গিয়ে আপনার বিনামূল্যের Gemini API key বসান (aistudio.google.com/apikey)।</li>
          <li><strong>Stories</strong> পাতায় গল্প লিখুন বা “বাংলা নমুনা” চাপুন, তারপর <em>Create story</em>।</li>
          <li><strong>Voices</strong> পাতায় প্রতিটি চরিত্রের ভয়েস বেছে নিন (▶ চাপলে শোনা যাবে)।</li>
          <li>গল্পটি খুলে <em>Generate audio</em> চাপুন, শেষে <em>Download WAV</em>।</li>
        </ol>
        <pre className={code}>{`মারা (ভয় পেয়ে): তুমি কি শব্দটা শুনেছ?
টোবিয়াস: ওটা শুধু বাতাস, মারা।
ঝড়ের রাতে বাতিঘরটা একা দাঁড়িয়ে ছিল।`}</pre>
        <ul className="list-disc space-y-1 pl-5">
          <li><code>নাম: সংলাপ</code> – ওই চরিত্র কথা বলবে।</li>
          <li><code>নাম (কীভাবে): সংলাপ</code> – ব্র্যাকেটের লেখা বলে দেয় কীভাবে বলতে হবে।</li>
          <li>নাম ছাড়া লাইন পড়বে “Narrator” (বর্ণনাকারী)।</li>
          <li><code>#</code> বা <code>//</code> দিয়ে শুরু হওয়া লাইন শুধু নোট – পড়া হবে না।</li>
          <li>একটি লাইন বদলালে শুধু সেই অংশটুকুই আবার তৈরি হবে।</li>
          <li>ফ্রি key-র সীমা কম – অ্যাপ নিজে অপেক্ষা করে আবার চেষ্টা করে।</li>
        </ul>
      </section>
    </div>
  );
}
