import { ImageResponse } from 'next/og';

export const runtime = 'edge';
export const alt = 'Memmix — Unified AI Coding Conversation Archive by Raghav Singla';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          backgroundColor: '#080a0d',
          color: '#edf2f7',
          padding: '64px',
          border: '2px solid #1f2733',
          fontFamily: 'sans-serif',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '18px' }}>
          <div
            style={{
              width: '54px',
              height: '54px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              border: '2px solid #f59e0b',
              backgroundColor: 'rgba(245, 158, 11, 0.12)',
              color: '#f59e0b',
              fontSize: '28px',
              fontWeight: 700,
            }}
          >
            M
          </div>
          <div style={{ fontSize: '28px', fontWeight: 700, letterSpacing: '0.06em' }}>MEMMIX</div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
          <div style={{ fontSize: '56px', fontWeight: 700, lineHeight: 1.08 }}>
            One home for all your{' '}
            <span style={{ color: '#f59e0b' }}>AI coding conversations.</span>
          </div>
          <div style={{ fontSize: '24px', color: '#94a3b8' }}>
            Sync Antigravity, Claude Code &amp; Codex across laptops · Redact secrets locally · Cross-agent handoff
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            borderTop: '1px solid #1f2733',
            paddingTop: '24px',
            fontSize: '20px',
            color: '#94a3b8',
          }}
        >
          <span>memmix.raghavsingla.tech</span>
          <span style={{ color: '#f59e0b' }}>Built by Raghav Singla</span>
        </div>
      </div>
    ),
    { ...size }
  );
}
