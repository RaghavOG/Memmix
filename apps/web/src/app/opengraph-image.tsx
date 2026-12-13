import { ImageResponse } from 'next/og';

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
          padding: '56px 64px',
          border: '2px solid #1f2733',
          fontFamily: 'sans-serif',
        }}
      >
        {/* Header Bar */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
            <div
              style={{
                width: '52px',
                height: '52px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                border: '2px solid #f59e0b',
                backgroundColor: 'rgba(245, 158, 11, 0.14)',
                color: '#f59e0b',
                fontSize: '28px',
                fontWeight: 800,
              }}
            >
              M
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <span style={{ fontSize: '28px', fontWeight: 800, letterSpacing: '0.08em' }}>MEMMIX</span>
              <span
                style={{
                  fontSize: '16px',
                  color: '#94a3b8',
                  border: '1px solid #242c38',
                  backgroundColor: '#11161d',
                  padding: '4px 10px',
                }}
              >
                v0.1.2
              </span>
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              fontSize: '18px',
              color: '#cbd5e1',
              border: '1px solid #242c38',
              backgroundColor: '#0f1318',
              padding: '10px 18px',
            }}
          >
            npm i -g memmix · pip install memmix
          </div>
        </div>

        {/* Hero Copy */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          <div style={{ display: 'flex', flexDirection: 'column', fontSize: '56px', fontWeight: 800, lineHeight: 1.08 }}>
            <span>One home for all your</span>
            <span style={{ color: '#f59e0b' }}>AI coding conversations.</span>
          </div>
          <div style={{ fontSize: '23px', color: '#94a3b8', lineHeight: 1.35 }}>
            Sync across laptops, redact secrets locally, and hand off threads between agents.
          </div>

          {/* Provider -> Storage Strip */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginTop: '8px' }}>
            <div
              style={{
                display: 'flex',
                padding: '8px 14px',
                fontSize: '17px',
                color: '#fcd34d',
                border: '1px solid rgba(245, 158, 11, 0.45)',
                backgroundColor: 'rgba(245, 158, 11, 0.1)',
              }}
            >
              Antigravity
            </div>
            <div
              style={{
                display: 'flex',
                padding: '8px 14px',
                fontSize: '17px',
                color: '#fdba74',
                border: '1px solid rgba(249, 115, 22, 0.45)',
                backgroundColor: 'rgba(249, 115, 22, 0.1)',
              }}
            >
              Claude Code
            </div>
            <div
              style={{
                display: 'flex',
                padding: '8px 14px',
                fontSize: '17px',
                color: '#6ee7b7',
                border: '1px solid rgba(16, 185, 129, 0.45)',
                backgroundColor: 'rgba(16, 185, 129, 0.1)',
              }}
            >
              OpenAI Codex
            </div>
            <span style={{ fontSize: '22px', color: '#64748b', margin: '0 6px' }}>→</span>
            <div
              style={{
                display: 'flex',
                padding: '8px 14px',
                fontSize: '17px',
                color: '#e2e8f0',
                border: '1px solid #242c38',
                backgroundColor: '#0f1318',
              }}
            >
              GitHub · MongoDB · PostgreSQL
            </div>
          </div>
        </div>

        {/* Footer */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            borderTop: '1px solid #1f2733',
            paddingTop: '22px',
            fontSize: '20px',
            color: '#94a3b8',
          }}
        >
          <span>https://memmix.raghavsingla.tech</span>
          <span style={{ color: '#f59e0b', fontWeight: 600 }}>Built by Raghav Singla</span>
        </div>
      </div>
    ),
    { ...size }
  );
}
