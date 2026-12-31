cask "chekakdroidtrim" do
  arch arm: "aarch64", intel: "x64"

  version "2.4.0"
  sha256 arm:   "a8d613eeb3a8b1d4d63e8ae451af40ae6c25c10ea6134029ca269e085f630e62",
         intel: "b2fad2b6617e087d0630bc35a4370d9ed7b4a57c28430b641a122426f589b68e"

  url "https://github.com/KosenkovPro/CheKakDroidTrim/releases/download/v#{version}/CheKakDroidTrim_#{version}_#{arch}.dmg"
  name "CheKakDroidTrim"
  desc "Manage Android system apps through ADB with local MCP support"
  homepage "https://kosenkovpro.github.io/CheKakDroidTrim/"

  app "CheKakDroidTrim.app"
end
