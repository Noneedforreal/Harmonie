// What's new in harmonie, newest first.
//
// harmonie shows the newest entry once, the first time someone opens a new
// version. Everyone can open the whole list again from Settings (Profile tab)
// or from "What's new" at the bottom of the home screen.
//
// At the start of each update, copy this to the top of the list and fill it in:
//
//   {
//     v: 20,                  // the new version: the same number as VERSION in js/app.js
//     date: 'January 2027',   // optional
//     items: [
//       { icon: 'sparkle', title: 'Something new', text: 'One or two short sentences about it.' },
//     ],
//   },
//
// icon is optional: any name from ICONS in js/ui.js. An entry whose number is
// higher than VERSION waits: it shows once that version is out.

export const NEWS = [
  {
    v: 23,
    date: 'December 2026',
    items: [
      { icon: 'bell', title: 'Six new ringtones', text: 'Pixel, an 8-bit game tune. Sunny, a marimba groove. Bounce, a club beat with voices. Strum, a guitar and a whistle. Daydream, calm lo-fi. And Old phone, the bell of a desk phone. Choose one in Settings → Sound & video: tap a ringtone to hear it, and again to stop it.' },
    ],
  },
  {
    v: 22,
    date: 'December 2026',
    items: [
      { icon: 'chat', title: 'Words, not texts', text: 'A message uses one word for each word in it, so “ok” uses 1 and a long one more. As you type, harmonie shows how many words are left, and tells you when you’re down to 100, 50 and 20. Each post gives you 150 words, and more with a longer streak.' },
      { icon: 'flame', title: 'Streak warnings', text: 'Haven’t posted yet today? The home screen shows how long your streak has left, and harmonie reminds you at 5, 8, 10 and 11 pm and at 11:45. You can turn the reminders off from your streak.' },
      { icon: 'camera', title: 'See how far it goes', text: 'After you take a photo or video, the camera shows how far your post will go, 1 to 7 steps, and you can change it there. Post is now the biggest button, in the middle, with Send beside it.' },
      { icon: 'shield', title: 'Fair for everyone', text: 'Streak days go by the real time, not your device’s clock. A backup brings back your friends and chats but not words you’ve used. Comments and text files use words too, like messages.' },
    ],
  },
  {
    v: 21,
    date: 'December 2026',
    items: [
      { icon: 'bell', title: 'Notifications on more phones', text: 'If tapping Turn on doesn’t bring up the question, harmonie shows where to allow notifications in your browser, with steps for Samsung Internet, Chrome, Firefox, Edge, Opera, Brave and Safari. Once you allow them, it finishes by itself.' },
      { icon: 'mobile', title: 'Opened inside another app?', text: 'Instagram, TikTok and other apps can’t show harmonie’s notifications. harmonie tells you, with a button to copy the link so you can open it in your browser.' },
      { icon: 'search', title: 'Web search with Marginalia', text: 'Chorus searches the web with Marginalia Search, an independent search engine, and names it under the results.' },
    ],
  },
  {
    v: 20,
    date: 'December 2026',
    items: [
      { icon: 'sparkle', title: 'Over 30 new message effects', text: 'Good morning brings the sun up, make a wish sends shooting stars, let’s go launches a rocket, and there’s Halloween, Diwali, Eid, snow, rain and much more, in English, French and Spanish. Send three or more of one emoji to make it rain.' },
      { icon: 'globe', title: 'Choose how far a post goes', text: 'Pick 1 to 7 steps when you post: 1 is only your friends, 2 is their friends too, and so on.' },
      { icon: 'trash', title: 'Deleted a post? Post again', text: 'After you delete a post, texting waits until your next one. Calls carry on as before.' },
      { icon: 'phone', title: 'A new ringtone', text: 'Harmonie is now a whole beat, with a hard kick, a deep bass and bright synths. Hear it in Settings › Sound & video.' },
    ],
  },
  {
    v: 19,
    date: 'December 2026',
    items: [
      { icon: 'bolt', title: 'Opens faster', text: 'harmonie fetches all its parts at once, and the password word lists only when you choose a password, so it opens sooner on a slow connection.' },
      { icon: 'image', title: 'Every picture is credited', text: 'Encore and Chorus name who made each picture and its license, and only show pictures whose license allows it. News links show their headline and a short bit, without the site’s photo.' },
      { icon: 'search', title: 'Web search through Brave', text: 'Chorus searches the web with Brave Search’s official service, and leaves out sites that ask programs not to read them.' },
      { icon: 'user', title: 'Easier with a screen reader', text: 'Every button says what it shows, and some light text is a little darker, so it’s easier to read. Settings › Profile now lists credits and licenses.' },
    ],
  },
  {
    v: 18,
    date: 'December 2026',
    items: [
      { icon: 'chat', title: 'Posts give you texts and calls', text: 'Each message uses a text, and calls use call time. Every post gives you more: 25 texts and 10 minutes of calls, for up to 10 posts a day. You start with 50 texts and 20 minutes.' },
      { icon: 'flame', title: 'A longer streak gives more', text: 'At day 3 each post gives 40 texts and 15 minutes, and more at each level. At day 100, texts and calls are unlimited.' },
      { icon: 'trash', title: 'Deleting a post takes it back', text: 'The texts and call time a post gave you go when you delete it.' },
      { icon: 'phone', title: 'Calls never cut off by surprise', text: 'harmonie tells you when 2 minutes are left. Out of time, you get a minute to post or say goodbye, and you can always answer a call.' },
      { icon: 'globe', title: 'Posts go further', text: 'Your posts go to your friends, then their friends, and on, up to 7 steps away from you. Choose Friends of friends or Only friends to keep one closer.' },
    ],
  },
  {
    v: 17,
    date: 'December 2026',
    items: [
      { icon: 'flame', title: 'Post streaks', text: 'Post every day to keep your streak going. It’s at the top of Posts: tap it to see your days and what you unlock next.' },
      { icon: 'gift', title: 'Limits that grow with your streak', text: 'A post starts with up to 10 emojis and 50 words. Keep your streak going for more: 15 emojis and 80 words at day 3, and no limits at all at day 100.' },
      { icon: 'sparkle', title: 'Bonus pop-ups', text: 'Every post gets a pop-up. Add a photo or a video, or tell a little more, and you get bigger ones.' },
      { icon: 'globe', title: 'Chorus searches the web', text: 'Chorus looks your question up on the web, reads the pages it finds and answers from them, with how many agree. It understands questions better too: how tall, when, who, how many, lists, steps and comparisons.' },
      { icon: 'search', title: 'Search Encore', text: 'Look for anything in Encore: articles, what people are sharing, tech stories and nature photos.' },
      { icon: 'infinity', title: 'Why this card?', text: 'Tap ⋯ on any Encore card to see why it was picked for you. How Encore picks what you see, in Encore’s settings, explains the whole recipe and what it has learned.' },
      { icon: 'phone', title: 'Steadier calls', text: 'When your connection gets better in the middle of a call, the sound no longer stops while the call switches over.' },
    ],
  },
  {
    v: 16,
    date: 'December 2026',
    items: [
      { icon: 'shield', title: 'Break-in alerts', text: 'harmonie stops a file with a virus or a program in disguise, someone pretending to be a friend, and wrong passwords, and tells you on the home screen.' },
      { icon: 'mobile', title: 'A copy of your account gets nothing', text: 'If your account turns up on a new device, your friends’ harmonie asks them before trusting it, and you’re told. Moving with a code works as before.' },
      { icon: 'lock', title: 'Stronger passwords', text: 'harmonie says when a password is easy to guess and can suggest one. Moving your account now asks for your password.' },
      { icon: 'bell', title: 'Notifications you can trust', text: 'A notification shows a name and words only when it really comes from that friend.' },
      { icon: 'globe', title: 'Your address stays yours', text: 'Only friends and your groups connect straight to your device, so nobody else sees your internet address.' },
      { icon: 'download', title: 'Backups', text: 'harmonie reminds you to save a backup of your account, and asks your browser to keep its data.' },
    ],
  },
  {
    v: 15,
    date: 'December 2026',
    items: [
      { icon: 'camera', title: 'One big button', text: 'Tap it for the camera: photos and videos with filters, sent to a friend or posted in a few taps. Hold it, and it splits into three.' },
      { icon: 'search', title: 'Chorus: ask anything', text: 'Hold the button, then Chorus. It asks several sources at once, gives you the answer, and shows how many of them agree and which you can trust most.' },
      { icon: 'posts', title: 'Posts', text: 'Hold the button, then Posts: what your friends and their friends share. Tap Send under a post to share it in a chat.' },
      { icon: 'infinity', title: 'Encore: everything else', text: 'Hold the button, then Encore: what the world is reading and sharing, in a feed that keeps going and learns what you like. It says when you’ve been scrolling for an hour; change that in its settings.' },
      { icon: 'sparkle', title: 'Message effects', text: 'Write “happy birthday” and balloons float up. Try congratulations, I love you, happy new year, merry Christmas and good night too. Emoji sent on their own come alive.' },
      { icon: 'mobile', title: 'Phone or computer', text: 'See whether a friend is on their phone or on their computer.' },
      { icon: 'wifiOff', title: 'When there’s no internet', text: 'harmonie shows it right away. What you send goes out as soon as you’re back online.' },
      { icon: 'phone', title: 'Easier call buttons', text: 'Five big buttons in calls. Your devices and a bigger call are at the top.' },
    ],
  },
  {
    v: 14,
    date: 'December 2026',
    items: [
      { icon: 'posts', title: 'Posts', text: 'Share photos and what you’re up to. Tap Posts at the top of the home screen, then New post.' },
      { icon: 'users', title: 'Friends and their friends', text: 'Your friends see your posts, and so do their friends, unless you choose Only friends. Nobody else can.' },
      { icon: 'heart', title: 'A feed that learns what you like', text: 'Like, comment and read, and the posts you care about come first. It learns on your device, and what it learns stays there.' },
      { icon: 'eyeOff', title: 'No AI unless you want it', text: 'Posts made with AI are hidden. To see them, turn on Show posts made with AI in Settings.' },
      { icon: 'speaker', title: 'Clear sound when someone talks loudly', text: 'Loud voices in calls no longer turn choppy.' },
      { icon: 'mic', title: 'The speaking ring, on top', text: 'The ring around whoever is talking is no longer hidden behind their picture.' },
      { icon: 'gift', title: 'What’s new', text: 'This page. Open it again any time from Settings, or from the bottom of the home screen.' },
    ],
  },
  {
    v: 13,
    items: [
      { icon: 'bell', title: 'A ringtone of our own', text: 'Calls ring with a tune made for harmonie.' },
      { icon: 'speaker', title: 'Louder calls on phones', text: 'Plus a Speaker button for speakerphone.' },
      { icon: 'video', title: 'Phone-shaped video', text: 'Video from phones is tall, so faces fit.' },
    ],
  },
  {
    v: 12,
    items: [
      { icon: 'qr', title: 'Sign in with a code on any network', text: 'The code from your other device works wherever you are.' },
      { icon: 'phone', title: 'Help for the Home Screen', text: 'Bring your account to harmonie on your Home Screen.' },
      { icon: 'check', title: 'Text that fits', text: 'Buttons and boxes fit their words on small phones.' },
    ],
  },
  {
    v: 11,
    items: [
      { icon: 'user', title: 'Sign in on the welcome screen', text: 'Move your account from another device, or restore a backup.' },
      { icon: 'lock', title: 'Safer', text: 'Fixes for weaknesses we found by attacking harmonie ourselves.' },
    ],
  },
  {
    v: 10,
    items: [
      { icon: 'bell', title: 'Notifications when harmonie is closed', text: 'Friends’ messages and calls reach you even with the app closed.' },
    ],
  },
  {
    v: 9,
    items: [
      { icon: 'phone', title: 'Full-screen calls', text: 'Incoming calls ring on the whole screen.' },
      { icon: 'chat', title: 'Message notifications', text: 'Know when friends write.' },
    ],
  },
  {
    v: 8,
    items: [
      { icon: 'phone', title: 'Calls on any network', text: 'Calls work even when a direct connection isn’t possible.' },
      { icon: 'mic', title: 'Help with the microphone and camera', text: 'Clear steps when they’re blocked.' },
    ],
  },
];
