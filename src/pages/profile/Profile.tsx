// src/pages/profile/Profile.tsx
import React, { useState } from 'react';
import { getStoredJournal } from '../../services/journalDb';
import { StockJournal } from '../../components/StockJournal';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { ProfileDesktop } from './ProfileDesktop';
import { ProfileMobile } from './ProfileMobile';

export interface ProfileViewProps {
  journalCount: number;
  onOpenJournal: () => void;
}

export const Profile: React.FC = () => {
  const isMobile = useMediaQuery('(max-width: 768px)');
  const [showJournal, setShowJournal] = useState(false);
  const journalEntries = getStoredJournal();

  const props: ProfileViewProps = {
    journalCount: journalEntries.length,
    onOpenJournal: () => setShowJournal(true),
  };

  return (
    <>
      {isMobile ? <ProfileMobile {...props} /> : <ProfileDesktop {...props} />}
      {showJournal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 animate-in fade-in duration-200">
          <div className="w-full max-w-4xl">
            <StockJournal onClose={() => setShowJournal(false)} />
          </div>
        </div>
      )}
    </>
  );
};

export default Profile;