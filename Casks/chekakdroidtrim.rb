cask "chekakdroidtrim" do
  arch arm: "aarch64", intel: "x64"

  version "1.1.0"
  sha256 arm:   "0626d4d73e3a6dde6b8ea6a823039d49f1dd1f439667ad1641d5da79f6dce3dd",
         intel: "acbdf31290e4fd0b21b1ac46f57090001b9268f827ce6feacd0232ba543274aa"

  url "https://github.com/KosenkovPro/CheKakDroidTrim/releases/download/v#{version}/CheKakDroidTrim_#{version}_#{arch}.dmg"
  name "CheKakDroidTrim"
  desc "Manage Android system apps through ADB with local MCP support"
  homepage "https://kosenkovpro.github.io/CheKakDroidTrim/"

  app "CheKakDroidTrim.app"
end
