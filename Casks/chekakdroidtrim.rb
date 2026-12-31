cask "chekakdroidtrim" do
  arch arm: "aarch64", intel: "x64"

  version "2.7.0"
  sha256 arm:   "06c3ef4ce73ea1017ea50c18ca773cb17bab4fe13cc8f9f6acab5d67edcc2151",
         intel: "ba0837d15587f161c79e88375b3e466022d90334435f80f3b2194535470f1f51"

  url "https://github.com/KosenkovPro/CheKakDroidTrim/releases/download/v#{version}/CheKakDroidTrim_#{version}_#{arch}.dmg"
  name "CheKakDroidTrim"
  desc "Manage Android system apps through ADB with local MCP support"
  homepage "https://kosenkovpro.github.io/CheKakDroidTrim/"

  app "CheKakDroidTrim.app"
end
