cask "chekakdroidtrim" do
  arch arm: "aarch64", intel: "x64"

  version "2.13.0"
  sha256 arm:   "1dbfbc8f47e808378723f14b6311fb390f7740d8dd5e46010964c51627f6d77b",
         intel: "51b282f4bc6c1e3b46a2b33aae96a1b101625e462658cec14c8c948c3c51da58"

  url "https://github.com/KosenkovPro/CheKakDroidTrim/releases/download/v#{version}/CheKakDroidTrim_#{version}_#{arch}.dmg"
  name "CheKakDroidTrim"
  desc "Manage Android system apps through ADB with local MCP support"
  homepage "https://kosenkovpro.github.io/CheKakDroidTrim/"

  app "CheKakDroidTrim.app"
end
