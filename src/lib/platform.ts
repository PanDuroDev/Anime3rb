// The platform the app runs on, read from the WebView's user agent.
// iPadOS reports a Mac user agent, so a "Mac" with a touch screen is an iPad.
const agent = typeof navigator === "undefined" ? "" : navigator.userAgent || "";
const touchPoints = typeof navigator === "undefined" ? 0 : navigator.maxTouchPoints || 0;

export const IS_ANDROID = /Android/i.test(agent);
export const IS_IOS = /iPhone|iPad|iPod/i.test(agent) || (/Macintosh/i.test(agent) && touchPoints > 1);
export const IS_MOBILE = IS_ANDROID || IS_IOS;
export const IS_WINDOWS = /Windows/i.test(agent);
export const IS_MACOS = !IS_IOS && /Macintosh|Mac OS X/i.test(agent);
export const IS_LINUX = !IS_ANDROID && /Linux|X11/i.test(agent);
