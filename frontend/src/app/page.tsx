import type { Metadata } from "next";
import { SignatureLanding } from "@/components/marketing/signature-landing";

export const metadata: Metadata = {
  title: "SUBMITSAFE — Small mistakes. Big consequences.",
  description:
    "Prepare, verify, and correct application documents before submission with SUBMITSAFE.",
};

export default function Home() {
  return <SignatureLanding />;
}
