import React from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import { controlButton } from '../theme/controls';

const ToggleButton = styled.button`
  ${controlButton}
  min-width: 80px;
`;

export const LanguageToggle: React.FC = () => {
  const { i18n } = useTranslation();
  
  const toggleLanguage = () => {
    const newLang = i18n.language === 'fr' ? 'en' : 'fr';
    i18n.changeLanguage(newLang);
  };
  
  return (
    <ToggleButton onClick={toggleLanguage} title={i18n.t('language.toggle')}>
      🌐 {i18n.language.toUpperCase()}
    </ToggleButton>
  );
};

export default LanguageToggle;
