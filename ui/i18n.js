"use strict";
const languages = Object.freeze({
  ru:"Русский", en:"English", "zh-Hans":"简体中文", "zh-Hant":"繁體中文",
  es:"Español", de:"Deutsch", fr:"Français", pt:"Português", it:"Italiano",
  ja:"日本語", ko:"한국어", tr:"Türkçe", pl:"Polski",
});
function systemLanguage(raw) {
  if (!raw || typeof raw !== "string") return "en";
  try {
    const locale = new Intl.Locale(raw.replaceAll("_","-"));
    if (locale.language === "zh")
      return locale.maximize().script === "Hant" ? "zh-Hant" : "zh-Hans";
    return Object.hasOwn(languages,locale.language) ? locale.language : "en";
  } catch { return "en"; }
}
