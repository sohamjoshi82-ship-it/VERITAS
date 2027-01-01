"use client";

import React, { useEffect, useState } from "react";
import Veritas3DExplorer from "@/components/veritas-3d-explorer";

export default function ExplorePage() {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-[#0F121E] text-[#CBD5F0]">
        <span className="font-mono text-mono-sm">Loading 3D Verification Pipeline…</span>
      </div>
    );
  }

  return <Veritas3DExplorer />;
}

