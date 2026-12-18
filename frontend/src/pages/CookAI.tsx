import React from 'react';
import BottomNavBar from '../components/BottomNavBar';

/**
 * 「쿡 AI」 탭(2026-12-18). 대화 화면 자체는 `RecipeChatWidget` 이 그린다 — 앱 전역에 한 번만 심겨 있어서
 * 다른 탭에 갔다 와도 하던 대화가 그대로 남는다. 이 화면은 그 아래 **하단 탭**만 맡는다.
 */
const CookAI: React.FC = () => (
  <div style={{ minHeight: '100dvh', background: 'var(--bg, #F5F5F7)' }}>
    <BottomNavBar activeTab="cook-ai" />
  </div>
);

export default CookAI;
