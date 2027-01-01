cask "chekakdroidtrim" do
  arch arm: "aarch64", intel: "x64"

  version "2.10.0"
  sha256 arm:   "416f2e22f8e8c5a0f2d81ba436ab924f64ab9e7be9da2abd9aff8a3a795eca1b",
         intel: "db86f5a431a43a251bee2fe917d160916538e7fd58fb264d69b66762a25d5499"

  url "https://github.com/KosenkovPro/CheKakDroidTrim/releases/download/v#{version}/CheKakDroidTrim_#{version}_#{arch}.dmg"
  name "CheKakDroidTrim"
  desc "Manage Android system apps through ADB with local MCP support"
  homepage "https://kosenkovpro.github.io/CheKakDroidTrim/"

  app "CheKakDroidTrim.app"
end
