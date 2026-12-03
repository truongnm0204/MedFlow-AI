import { useAuthStore } from '@/features/auth/store/auth.store';
import { AppHeader } from '@/shared/components/layout/app-header';
import { PatientFooter } from '@/shared/components/layout/patient-footer';

import { AiTriageBanner } from '../components/ai-triage-banner';
import { DoctorsSection } from '../components/doctors-section';
import { GuaranteeSection } from '../components/guarantee-section';
import { HeroSection } from '../components/hero-section';
import { HospitalHighlightsSection } from '../components/hospital-highlights-section';
import { JourneySection } from '../components/journey-section';
import { NewsHighlightsSection } from '../components/news-highlights-section';
import { PatientHomeHub } from '../components/patient-home-hub';
import { SpecialtiesSection } from '../components/specialties-section';

export function HomePage() {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const user = useAuthStore((s) => s.user);

  const userRoles = user?.roles ?? [];
  const isPatientPortalView =
    isAuthenticated && (userRoles.length === 0 || userRoles.includes('PATIENT'));

  return (
    <div className="flex min-h-screen flex-col bg-canvas font-sans text-ink antialiased">
      <AppHeader />

      <main className="flex-1">
        {isPatientPortalView ? (
          <PatientHomeHub user={user} />
        ) : (
          <>
            <HeroSection />
            <HospitalHighlightsSection />
            <AiTriageBanner />
            <SpecialtiesSection />
            <DoctorsSection />
            <JourneySection />
            <NewsHighlightsSection />
            <GuaranteeSection />
          </>
        )}
      </main>

      <PatientFooter />
    </div>
  );
}
