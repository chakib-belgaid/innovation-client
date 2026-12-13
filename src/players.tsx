import { Crown, Flower2, Landmark, TreePine } from "lucide-react";
import type { Seat } from "./model";
import "./players.css";

const emblems = { you: Crown, bot: Landmark, bot2: TreePine, bot3: Flower2 };

export function Emblem({ seat }: { seat: Seat }) {
  const Icon = emblems[seat];
  return <Icon aria-hidden="true" />;
}
