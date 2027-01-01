cask "chekakdroidtrim" do
  arch arm: "aarch64", intel: "x64"

  version "2.12.0"
  sha256 arm:   "897fe3783f97c3daecf5b5c25d7c3818e69e068603369709d0592c5f600405c3",
         intel: "892604f33c5c6290ba2c94459b25075b6b3137c327e452302bd687f99baae89d"

  url "https://github.com/KosenkovPro/CheKakDroidTrim/releases/download/v#{version}/CheKakDroidTrim_#{version}_#{arch}.dmg"
  name "CheKakDroidTrim"
  desc "Manage Android system apps through ADB with local MCP support"
  homepage "https://kosenkovpro.github.io/CheKakDroidTrim/"

  app "CheKakDroidTrim.app"
end
