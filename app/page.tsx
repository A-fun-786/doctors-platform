import Navbar from "@/components/landing/Navbar";
import ApexOwnerAutoRedirect from "@/components/landing/ApexOwnerAutoRedirect";
import Hero from "@/components/landing/Hero";
import Features from "@/components/landing/Features";
import PreviewSection from "@/components/landing/PreviewSection";
import HowItWorks from "@/components/landing/HowItWorks";
import Testimonials from "@/components/landing/Testimonials";
import FAQ from "@/components/landing/FAQ";
import CTA from "@/components/landing/CTA";
import Footer from "@/components/landing/Footer";

export default function Home() {
  return (
    <main className="min-h-screen flex flex-col bg-white">
      <ApexOwnerAutoRedirect />
      <Navbar />
      <Hero />
      <Features />
      <PreviewSection />
      <HowItWorks />
      <Testimonials />
      <FAQ />
      <CTA />
      <Footer />
    </main>
  );
}
