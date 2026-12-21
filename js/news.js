// What's new in harmonie, newest first.
//
// harmonie shows the newest entry once, the first time someone opens a new
// version. Everyone can open the whole list again from Settings (Profile tab)
// or from "What's new" at the bottom of the home screen.
//
// At the start of each update, copy this to the top of the list and fill it in:
//
//   {
//     v: 15,                  // the new version: the same number as VERSION in js/app.js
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
