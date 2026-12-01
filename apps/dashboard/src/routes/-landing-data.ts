import { Layers3, Library, RadioTower, ShieldCheck, Workflow } from "lucide-react";
import type { ProductProofScene } from "./-landing-proof.tsx";

export const trustedTerms = [
  "Identity",
  "SourceCollection",
  "Generation",
  "Run stages",
  "ContentPackage",
  "Publication",
];

export const bentoCards = [
  {
    title: "Signals become editorial judgment",
    detail:
      "Source freshness, trend clustering, audience fit and skip reasons stay inside the run, not scattered across pages.",
    className: "lg:col-span-7 lg:row-span-2",
    scene: "radar",
    icon: RadioTower,
  },
  {
    title: "Drafts respect the identity",
    detail:
      "One trend can become four distinct angles because identity is separated from the publish destination.",
    className: "lg:col-span-5 lg:row-span-2",
    scene: "identity",
    icon: Layers3,
  },
  {
    title: "Guardrails before publishing",
    detail:
      "Fact risk, title strength, structure quality and package readiness are visible before any destination publishes.",
    className: "lg:col-span-4 lg:row-span-2",
    scene: "quality",
    icon: ShieldCheck,
  },
  {
    title: "Every run leaves a trail",
    detail:
      "HTML, JSON, images, destination attempts and learning notes are searchable after the package is generated.",
    className: "lg:col-span-4 lg:row-span-2",
    scene: "library",
    icon: Library,
  },
  {
    title: "Operators keep momentum",
    detail:
      "Platform drafts, matrix runs and destination retries are designed as daily actions, not hidden admin chores.",
    className: "lg:col-span-4 lg:row-span-2",
    scene: "publish",
    icon: Workflow,
  },
] satisfies {
  title: string;
  detail: string;
  className: string;
  scene: ProductProofScene;
  icon: typeof RadioTower;
}[];

export const storyCards = [
  {
    title: "Sources watch the market while you keep taste.",
    detail:
      "Providers, source health and candidate topics are ranked into a usable editorial queue.",
    scene: "radar",
  },
  {
    title: "Topics stay inside the run where decisions belong.",
    detail:
      "The product remembers why a theme was chosen, delayed or rejected, so judgment compounds.",
    scene: "package",
  },
  {
    title: "One signal can become identity-aware variants.",
    detail:
      "Profiles, templates, model settings and image options are progressive instead of overwhelming.",
    scene: "identity",
  },
  {
    title: "Quality review protects packages before publishing pressure wins.",
    detail:
      "Scores, revision suggestions, learning notes and artifact previews form a real publishing gate.",
    scene: "quality",
  },
] satisfies {
  title: string;
  detail: string;
  scene: ProductProofScene;
}[];

export const galleryCards = [
  {
    title: "Hero product in action",
    detail: "Today's cockpit shows next action, latest package and publish readiness.",
    scene: "cockpit",
  },
  {
    title: "Trend radar to topic decision",
    detail: "Source freshness and editorial decisions stay inside a single run.",
    scene: "radar",
  },
  {
    title: "Matrix identity generation",
    detail: "One signal becomes identity-aware drafts without mixing publication destinations.",
    scene: "identity",
  },
  {
    title: "Quality and publish guardrails",
    detail: "The package is frozen before preview, approval or external delivery.",
    scene: "quality",
  },
  {
    title: "Artifact library preview",
    detail: "HTML, JSON, images and publish attempts remain scoped to the selected run.",
    scene: "library",
  },
] satisfies {
  title: string;
  detail: string;
  scene: ProductProofScene;
}[];

export const scrubText =
  "TrendPublish turns the messy middle of AI content operations into one precise product loop: source, decide, create, review, package, publish and learn. It feels like a creator workspace because the interface is built around momentum, taste and confidence instead of configuration sprawl.";
