cask "chekakdroidtrim" do
  arch arm: "aarch64", intel: "x64"

  version "2.3.0"
  sha256 arm:   "be8557d7253fbd812453c2983f37f4db078a59be564a99d2e3a83409b10fe002",
         intel: "45f20422c9022fe0269fe08aeb6aa2ddb6a7c26b1da49f375c4536b516b0c6a0"

  url "https://github.com/KosenkovPro/CheKakDroidTrim/releases/download/v#{version}/CheKakDroidTrim_#{version}_#{arch}.dmg"
  name "CheKakDroidTrim"
  desc "Manage Android system apps through ADB with local MCP support"
  homepage "https://kosenkovpro.github.io/CheKakDroidTrim/"

  app "CheKakDroidTrim.app"
end
