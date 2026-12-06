import { Suspense } from "react";
import StaffResetPasswordForm from "@/components/auth/StaffResetPasswordForm";
import { BRAND_CONFIG } from "@/config/brand.config";

export const metadata = {
  title: BRAND_CONFIG.formatMetaTitle("Staff Password Reset"),
  description: `Set up or reset your ${BRAND_CONFIG.name} staff portal password using a clinic-issued 6-digit code.`,
};

export default function StaffResetPasswordPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-slate-50" />}>
      <StaffResetPasswordForm />
    </Suspense>
  );
}
