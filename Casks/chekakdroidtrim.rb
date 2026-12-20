cask "chekakdroidtrim" do
  arch arm: "aarch64", intel: "x64"

  version "1.5.0"
  sha256 arm:   "e1282024f8449a841bc356577789cfdd3f4b6871a43ef6072e7c10b791766d48",
         intel: "d4ab2647698a49a0faeda09dba3366031f70a3093899c09055a2ef92912c16ff"

  url "https://github.com/KosenkovPro/CheKakDroidTrim/releases/download/v#{version}/CheKakDroidTrim_#{version}_#{arch}.dmg"
  name "CheKakDroidTrim"
  desc "Manage Android system apps through ADB with local MCP support"
  homepage "https://kosenkovpro.github.io/CheKakDroidTrim/"

  app "CheKakDroidTrim.app"
end
