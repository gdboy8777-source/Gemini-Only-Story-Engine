using System.Reflection;
using System.Windows;
using System.Windows.Documents;
using System.Windows.Media;

namespace GeminiStoryEngine.Desktop;

public static class AppInfo
{
    public static string Version { get; } =
        (Assembly.GetExecutingAssembly().GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion ?? "0.0.0")
        .Split('+')[0];
}

public partial class HelpWindow : Window
{
    public bool InsertExample { get; private set; }

    public HelpWindow()
    {
        InitializeComponent();
        Title = $"How to use – সহায়িকা   (v{AppInfo.Version})";
        Build();
    }

    private void Heading(string text) =>
        HelpText.Inlines.Add(new Run(text + "\n") { FontSize = 16, FontWeight = FontWeights.Bold, Foreground = (Brush)FindResource("PrimaryBrush") });

    private void Sub(string text) =>
        HelpText.Inlines.Add(new Run("\n" + text + "\n") { FontWeight = FontWeights.SemiBold });

    private void Body(string text) => HelpText.Inlines.Add(new Run(text + "\n"));

    private void Code(string text) =>
        HelpText.Inlines.Add(new Run(text + "\n") { FontFamily = new FontFamily("Consolas, Nirmala UI"), Background = new SolidColorBrush(Color.FromRgb(0xF1, 0xF2, 0xF8)) });

    private void Build()
    {
        Heading("🎙 Gemini-Only Story Engine – quick guide");
        Body("Turn a text script into a fully voiced audio story. Every character gets its own Gemini voice.");

        Sub("The 4 steps");
        Body("1. Connect an API key (top right → “API keys”). A free Gemini key is enough to start.\n" +
             "2. Write your story on the left, or press “Open…” / “Sample”.\n" +
             "3. Check the voices on the right (▶ plays a preview), then press “Generate audio”.\n" +
             "4. Press “Export audio” and save it as MP3 or WAV.");

        Sub("How to write the script");
        Code("The lighthouse stood alone against the storm.\n" +
             "Mara (nervously): Did you hear that?\n" +
             "Tobias: It's only the wind, Mara.\n" +
             "Mara (whispering): The wind doesn't knock.");
        Body("• Name: text  →  that character speaks.\n" +
             "• Name (how): text  →  the part in brackets tells the voice how to speak (whispering, angry, sleepy…).\n" +
             "• A line without a name is read by the Narrator.\n" +
             "• Lines starting with # or // are notes and are not spoken.\n" +
             "• “Chapter 1: …” and “Scene 2: …” are read by the Narrator, not treated as characters.\n" +
             "• Names can be in any language, e.g.  মারা: তুমি কি শুনেছ?");

        Sub("More voices & several keys");
        Body("• Open “🔑 API keys” and add as many Gemini keys as you like. When one runs out of quota (or is rejected) the app switches to the next key by itself.\n" +
             "• Add an OpenAI or ElevenLabs key to unlock their voices. ElevenLabs loads every voice of your account (hundreds).\n" +
             "• Click the voice button of a character to open the voice browser: search, filter by service or gender, and press ▶ Hear to listen first.\n" +
             "• Characters can mix services (e.g. Narrator = Gemini, Mara = ElevenLabs). Parts with mixed services are created line by line.\n" +
             "• Drag the thin bars between the panels to resize them. The character list scrolls when you have many characters.");

        Sub("Good to know");
        Body("• Your work is saved automatically. Pick older stories from the list at the top.\n" +
             "• If you change one line, only that part is generated again – the rest is reused.\n" +
             "• Changing a character's voice or style makes only that character's parts “Waiting” again.\n" +
             "• Right-click a part to play it, redo it, or copy its text.\n" +
             "• With the default model you can add sounds in the text: <laugh>  <sigh>  <breath>  <short pause>  <long pause>\n" +
             "• Free keys have low limits. The app waits and retries by itself – just let it work.\n" +
             "• Press Ctrl+S to save, F5 to generate.");

        Sub("Problems?");
        Body("• “API key rejected” – remove it and add the key again (top right → API keys).\n" +
             "• “Rate limit / quota” – wait a minute, then press Generate again. Finished parts are never lost.\n" +
             "• Settings → “Open log file” shows technical details you can send to support.\n" +
             "• Reset everything: close the app and delete the folder  %LocalAppData%\\GeminiStoryEngine");

        HelpText.Inlines.Add(new LineBreak());
        Heading("🇧🇩 বাংলায় সংক্ষিপ্ত গাইড");
        Body("একটি লেখা (স্ক্রিপ্ট) থেকে অনেক চরিত্রের কণ্ঠে সম্পূর্ণ অডিও গল্প তৈরি করে – প্রতিটি চরিত্রের জন্য আলাদা Gemini ভয়েস।");

        Sub("৪টি ধাপ");
        Body("১. উপরে ডানদিকে “API key” চাপুন এবং আপনার বিনামূল্যের Gemini API key বসান (aistudio.google.com/apikey থেকে নিন)।\n" +
             "২. বাঁ দিকে গল্প লিখুন, অথবা “Open…” / “Sample” চাপুন।\n" +
             "৩. ডান দিকে প্রতিটি চরিত্রের ভয়েস দেখুন (▶ চাপলে ভয়েসটি শোনা যাবে), তারপর “Generate audio” চাপুন।\n" +
             "৪. “Export audio” চাপুন এবং MP3 বা WAV হিসেবে সেভ করুন।");

        Sub("আরও ভয়েস ও একাধিক API key");
        Body("• “API keys” থেকে যত খুশি Gemini key যোগ করুন – একটির কোটা শেষ হলে অ্যাপ নিজেই পরের key-তে চলে যায়।\n" +
             "• OpenAI বা ElevenLabs key যোগ করলে তাদের সব ভয়েস ভয়েস-লিস্টে চলে আসে (ElevenLabs-এ শত শত ভয়েস)।\n" +
             "• চরিত্রের ভয়েস-বাটনে ক্লিক করলে সার্চ করা যায় এমন তালিকা খোলে; ▶ Hear চেপে আগে শুনে নিন।\n" +
             "• এক চরিত্রের জন্য Gemini, অন্যজনের জন্য OpenAI/ElevenLabs – মিশিয়ে ব্যবহার করা যায়।");

        Sub("কীভাবে লিখবেন");
        Code("মারা (ভয় পেয়ে): তুমি কি শব্দটা শুনেছ?\n" +
             "টোবিয়াস: ওটা শুধু বাতাস, মারা।\n" +
             "ঝড়ের রাতে বাতিঘরটা একা দাঁড়িয়ে ছিল।");
        Body("• নাম: সংলাপ  →  ওই চরিত্র কথা বলবে।\n" +
             "• নাম (কীভাবে): সংলাপ  →  ব্র্যাকেটের লেখা বলে দেয় কীভাবে বলতে হবে (ফিসফিস করে, রেগে গিয়ে…)।\n" +
             "• নাম ছাড়া লাইন পড়বে “Narrator” (বর্ণনাকারী)।\n" +
             "• # বা // দিয়ে শুরু হওয়া লাইন শুধু নোট – পড়া হবে না।\n" +
             "• নাম বাংলা বা যেকোনো ভাষায় হতে পারে।");

        Sub("জেনে রাখুন");
        Body("• আপনার কাজ নিজে থেকেই সেভ হয়। পুরনো গল্প উপরের তালিকা থেকে খুলুন।\n" +
             "• একটি লাইন বদলালে শুধু সেই অংশটুকুই আবার তৈরি হবে।\n" +
             "• ফ্রি key-র সীমা কম – অ্যাপ নিজে অপেক্ষা করে আবার চেষ্টা করে। তৈরি হওয়া অংশ কখনও হারায় না।\n" +
             "• সমস্যা হলে Settings → “Open log file” দেখুন।");
    }

    private void Example_Click(object sender, RoutedEventArgs e)
    {
        InsertExample = true;
        DialogResult = true;
    }
}
