import type React from "react";
import {
  GitBranch,
  Layers3,
  Library,
  PackageCheck,
  RadioTower,
  SendHorizontal,
  ShieldCheck,
  Sparkles,
  Workflow,
} from "lucide-react";

export type ProductProofScene =
  | "cockpit"
  | "radar"
  | "identity"
  | "quality"
  | "library"
  | "publish"
  | "package";

export function ProductProofBackdrop({ scene }: { scene: ProductProofScene }) {
  return (
    <div className="h-full w-full scale-110 opacity-80 blur-[0.2px]">
      <ProductProofFrame scene={scene} compact />
    </div>
  );
}

export function ProductProofFrame({
  scene,
  compact = false,
  dark = false,
}: {
  scene: ProductProofScene;
  compact?: boolean;
  dark?: boolean;
}) {
  const shellTone = dark
    ? "border-white/10 bg-[#0f0f0d] text-white"
    : "border-[#111]/10 bg-[#f8f4eb] text-[#111]";
  const headerTone = dark ? "border-white/10 bg-white/[0.06]" : "border-[#111]/10 bg-white";
  return (
    <div
      className={[
        "relative aspect-[16/9] overflow-hidden transition-transform duration-700 ease-out group-hover:scale-[1.025]",
        compact ? "min-h-full" : "",
        shellTone,
      ].join(" ")}
    >
      <div className="absolute inset-0 opacity-[0.12] [background-image:linear-gradient(to_right,currentColor_1px,transparent_1px),linear-gradient(to_bottom,currentColor_1px,transparent_1px)] [background-size:46px_46px]" />
      <div className="relative grid h-full grid-rows-[48px_minmax(0,1fr)]">
        <div className={["flex items-center justify-between border-b px-4", headerTone].join(" ")}>
          <div className="flex items-center gap-2">
            <span className="size-2 rounded-full bg-[#c83232]" />
            <span className="size-2 rounded-full bg-[#d99a28]" />
            <span className="size-2 rounded-full bg-[#137a4a]" />
          </div>
          <div className="text-[10px] font-black uppercase text-current/48">
            {proofSceneTitle(scene)}
          </div>
          {proofSceneIcon(scene)}
        </div>
        <div className="min-h-0 p-3 md:p-4">
          {scene === "cockpit" && <CockpitProof dark={dark} />}
          {scene === "radar" && <RadarProof dark={dark} />}
          {scene === "identity" && <IdentityProof dark={dark} />}
          {scene === "quality" && <QualityProof dark={dark} />}
          {scene === "library" && <LibraryProof dark={dark} />}
          {scene === "publish" && <PublishProof dark={dark} />}
          {scene === "package" && <PackageProof dark={dark} />}
        </div>
      </div>
    </div>
  );
}

function CockpitProof({ dark }: { dark: boolean }) {
  return (
    <div className="grid h-full gap-3 md:grid-cols-[1.1fr_0.9fr]">
      <ProofPanel dark={dark} className="flex flex-col justify-between">
        <div>
          <div className="flex items-center gap-2 text-sm font-black">
            <Sparkles className="size-4 text-[#f15a24]" />
            Today's publishing cockpit
          </div>
          <p className="mt-2 text-xs leading-5 text-current/54">
            Next best action is generated from identity, source freshness and package readiness.
          </p>
        </div>
        <div className="grid gap-2">
          {[
            ["Run dry preview", "Ready"],
            ["Package handoff", "2 destinations"],
            ["Quality risk", "Low"],
          ].map(([label, value]) => (
            <ProofRow key={label} label={label} value={value} dark={dark} />
          ))}
        </div>
      </ProofPanel>
      <div className="grid gap-3">
        <ProofMetric label="Quality" value="87" dark={dark} />
        <ProofMetric label="Preview destinations" value="3" dark={dark} />
        <ProofPanel dark={dark}>
          <div className="text-xs font-black uppercase text-current/48">Launch path</div>
          <ProofStepper dark={dark} steps={["Identity", "Generation", "Package", "Preview"]} />
        </ProofPanel>
      </div>
    </div>
  );
}

function RadarProof({ dark }: { dark: boolean }) {
  return (
    <div className="grid h-full gap-3 md:grid-cols-[0.9fr_1.1fr]">
      <ProofPanel dark={dark}>
        <div className="flex items-center gap-2 text-sm font-black">
          <RadioTower className="size-4 text-[#f15a24]" />
          Source health
        </div>
        <div className="mt-4 grid gap-3">
          {[
            ["OpenAI", "92%"],
            ["Hacker News", "78%"],
            ["Arxiv", "64%"],
          ].map(([label, value], index) => (
            <div key={label}>
              <div className="flex justify-between text-xs font-bold text-current/58">
                <span>{label}</span>
                <span>{value}</span>
              </div>
              <div className="mt-1 h-2 overflow-hidden rounded-full bg-current/10">
                <div
                  className="h-full rounded-full bg-[#f15a24]"
                  style={{ width: `${92 - index * 14}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      </ProofPanel>
      <ProofPanel dark={dark}>
        <div className="text-xs font-black uppercase text-current/48">Topic decision</div>
        <div className="mt-3 grid gap-2">
          {[
            ["AI browsers", "Adopt"],
            ["Agent memory", "Lock"],
            ["Model pricing", "Skip"],
          ].map(([label, value]) => (
            <ProofRow key={label} label={label} value={value} dark={dark} />
          ))}
        </div>
      </ProofPanel>
    </div>
  );
}

function IdentityProof({ dark }: { dark: boolean }) {
  return (
    <div className="grid h-full gap-3 md:grid-cols-3">
      {[
        ["Founder voice", "direct, practical", "92"],
        ["Lab voice", "dense, technical", "88"],
        ["Operator voice", "brief, tactical", "84"],
      ].map(([name, detail, score]) => (
        <ProofPanel key={name} dark={dark} className="flex flex-col">
          <div className="grid size-10 place-items-center rounded-2xl bg-[#f15a24] text-sm font-black text-white">
            {name.slice(0, 1)}
          </div>
          <div className="mt-auto">
            <div className="text-sm font-black">{name}</div>
            <div className="mt-1 text-xs text-current/54">{detail}</div>
            <div className="mt-4 text-3xl font-black">{score}</div>
          </div>
        </ProofPanel>
      ))}
    </div>
  );
}

function QualityProof({ dark }: { dark: boolean }) {
  return (
    <div className="grid h-full gap-3 md:grid-cols-[0.86fr_1.14fr]">
      <ProofPanel dark={dark} className="grid place-items-center text-center">
        <div>
          <ShieldCheck className="mx-auto size-8 text-[#137a4a]" />
          <div className="mt-4 text-6xl font-black leading-none">87</div>
          <div className="mt-2 text-xs font-bold uppercase text-current/48">Quality score</div>
        </div>
      </ProofPanel>
      <ProofPanel dark={dark}>
        <div className="text-sm font-black">Guardrails</div>
        <div className="mt-4 grid gap-2">
          {[
            ["Fact risk", "Low"],
            ["Title strength", "Repair suggested"],
            ["Package contract", "Ready"],
            ["External publish", "Needs confirmation"],
          ].map(([label, value]) => (
            <ProofRow key={label} label={label} value={value} dark={dark} />
          ))}
        </div>
      </ProofPanel>
    </div>
  );
}

function LibraryProof({ dark }: { dark: boolean }) {
  return (
    <div className="grid h-full gap-3 md:grid-cols-[1fr_0.78fr]">
      <ProofPanel dark={dark}>
        <div className="flex items-center gap-2 text-sm font-black">
          <Library className="size-4 text-[#f15a24]" />
          Run-scoped artifacts
        </div>
        <div className="mt-4 grid gap-2">
          {[
            ["preview.html", "HTML"],
            ["quality-review.json", "JSON"],
            ["cover.png", "Image"],
            ["publish-attempt.json", "Status"],
          ].map(([label, value]) => (
            <ProofRow key={label} label={label} value={value} dark={dark} />
          ))}
        </div>
      </ProofPanel>
      <ProofPanel dark={dark} className="flex flex-col justify-between">
        <PackageCheck className="size-7 text-[#137a4a]" />
        <div>
          <div className="text-2xl font-black">ContentPackage</div>
          <p className="mt-2 text-xs leading-5 text-current/54">
            Frozen context: body, media, identity, review and handoff contract.
          </p>
        </div>
      </ProofPanel>
    </div>
  );
}

function PublishProof({ dark }: { dark: boolean }) {
  return (
    <div className="grid h-full gap-3 md:grid-cols-[0.82fr_1.18fr]">
      <ProofPanel dark={dark}>
        <div className="flex items-center gap-2 text-sm font-black">
          <SendHorizontal className="size-4 text-[#f15a24]" />
          Publish destinations
        </div>
        <ProofStepper dark={dark} steps={["Prepare", "Preview", "Upload", "Publish"]} />
      </ProofPanel>
      <ProofPanel dark={dark}>
        <div className="text-xs font-black uppercase text-current/48">Handoff result</div>
        <div className="mt-4 grid gap-2">
          {[
            ["Platform preview", "No external touch"],
            ["Asset upload", "Checksum verified"],
            ["Live delivery", "Per destination"],
          ].map(([label, value]) => (
            <ProofRow key={label} label={label} value={value} dark={dark} />
          ))}
        </div>
      </ProofPanel>
    </div>
  );
}

function PackageProof({ dark }: { dark: boolean }) {
  return (
    <div className="grid h-full gap-3 md:grid-cols-[1fr_1fr]">
      <ProofPanel dark={dark}>
        <div className="flex items-center gap-2 text-sm font-black">
          <GitBranch className="size-4 text-[#f15a24]" />
          Run stages
        </div>
        <ProofStepper dark={dark} steps={["Prepare", "Brief", "Source", "Review", "Build"]} />
      </ProofPanel>
      <ProofPanel dark={dark}>
        <div className="text-sm font-black">Package contract</div>
        <p className="mt-3 text-xs leading-5 text-current/54">
          Publishing receives the whole package context, not a loose HTML file.
        </p>
        <div className="mt-4 grid grid-cols-2 gap-2">
          {["html", "json", "media", "review"].map((item) => (
            <span
              key={item}
              className="rounded-full bg-current/10 px-3 py-1 text-center text-[10px] font-black uppercase"
            >
              {item}
            </span>
          ))}
        </div>
      </ProofPanel>
    </div>
  );
}

function ProofPanel({
  dark,
  children,
  className = "",
}: {
  dark: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={[
        "min-w-0 rounded-[20px] border p-4",
        dark ? "border-white/10 bg-white/[0.06]" : "border-[#111]/10 bg-white",
        className,
      ].join(" ")}
    >
      {children}
    </div>
  );
}

function ProofRow({ label, value, dark }: { label: string; value: string; dark: boolean }) {
  return (
    <div
      className={[
        "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-xl px-3 py-2 text-xs",
        dark ? "bg-white/[0.06]" : "bg-[#f5f1e8]",
      ].join(" ")}
    >
      <span className="min-w-0 truncate font-bold text-current/62">{label}</span>
      <span className="font-black">{value}</span>
    </div>
  );
}

function ProofMetric({ label, value, dark }: { label: string; value: string; dark: boolean }) {
  return (
    <ProofPanel dark={dark}>
      <div className="text-xs font-bold uppercase text-current/48">{label}</div>
      <div className="mt-1 text-4xl font-black leading-none">{value}</div>
    </ProofPanel>
  );
}

function ProofStepper({ steps, dark }: { steps: string[]; dark: boolean }) {
  return (
    <div className="mt-4 grid gap-2">
      {steps.map((step, index) => (
        <div key={step} className="flex items-center gap-2">
          <span
            className={[
              "grid size-6 shrink-0 place-items-center rounded-full text-[10px] font-black",
              index === steps.length - 1
                ? "bg-[#137a4a] text-white"
                : dark
                  ? "bg-white/12 text-white/70"
                  : "bg-[#111]/10 text-[#111]/62",
            ].join(" ")}
          >
            {index + 1}
          </span>
          <span className="min-w-0 truncate text-xs font-bold text-current/62">{step}</span>
        </div>
      ))}
    </div>
  );
}

function proofSceneTitle(scene: ProductProofScene) {
  switch (scene) {
    case "cockpit":
      return "Workspace";
    case "radar":
      return "Trend radar";
    case "identity":
      return "Identity matrix";
    case "quality":
      return "Quality review";
    case "library":
      return "Artifact library";
    case "publish":
      return "Publish path";
    case "package":
      return "Run stages";
  }
}

function proofSceneIcon(scene: ProductProofScene) {
  const className = "size-5 text-current/50";
  switch (scene) {
    case "cockpit":
      return <Workflow className={className} />;
    case "radar":
      return <RadioTower className={className} />;
    case "identity":
      return <Layers3 className={className} />;
    case "quality":
      return <ShieldCheck className={className} />;
    case "library":
      return <Library className={className} />;
    case "publish":
      return <SendHorizontal className={className} />;
    case "package":
      return <PackageCheck className={className} />;
  }
}
