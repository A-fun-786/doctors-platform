import Navbar from "@/components/landing/Navbar";
import ApexOwnerAutoRedirect from "@/components/landing/ApexOwnerAutoRedirect";
import Hero from "@/components/landing/Hero";
import Features from "@/components/landing/Features";
import HowItWorks from "@/components/landing/HowItWorks";
import Testimonials from "@/components/landing/Testimonials";
import FAQ from "@/components/landing/FAQ";
import Footer from "@/components/landing/Footer";

export default function Home() {
  return (
    <main id="top" className="min-h-screen flex flex-col bg-hospital-surface">
      <ApexOwnerAutoRedirect />
      <Navbar />
      <Hero />
      <Features />
      <HowItWorks />
      <Testimonials />
      <FAQ />
      <Footer />
    </main>
  );
}
