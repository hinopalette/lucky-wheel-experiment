"use strict";

window.RecruitmentSource = {
  capture() {
    const params = new URLSearchParams(window.location.search);
    const sources = params.getAll("source");
    const source = sources.length === 1 && ["snowball", "crowdworks"].includes(sources[0])
      ? sources[0] : "unknown";
    const key = `lucky-wheel-recruitment-${window.SaveTestConfig.projectRef}`;
    try {
      if (params.has("source")) {
        window.sessionStorage.setItem(key, source);
        return source;
      }
      const saved = window.sessionStorage.getItem(key);
      return ["snowball", "crowdworks"].includes(saved) ? saved : "unknown";
    } catch {
      return source;
    }
  }
};
