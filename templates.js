/**
 * templates.js
 * Built-in & custom reusable motion graphics templates that insert editable timeline clips
 * and/or studio script snippets.
 */

window.StudioTemplates = (function () {
  const BUILTIN_TEMPLATES = [
    {
      id: 'tpl_gaming_title',
      category: 'Gaming',
      name: '🔥 Neon Gaming Title',
      clips: [
        {
          type: 'motion',
          name: 'Gaming Banner Box',
          shapeType: 'roundRect',
          x: 640, y: 360, width: 620, height: 110,
          color: '#4f46e5',
          opacity: 0.9,
          rotation: 0,
          duration: 3.5,
          animation: 'zoomIn',
          transition: 'pop'
        },
        {
          type: 'text',
          name: 'Gaming Headline',
          text: 'EPIC VICTORY ROYALE',
          x: 640, y: 360, width: 580, height: 60,
          fontSize: 44,
          color: '#facc15',
          fontFamily: 'Impact, sans-serif',
          align: 'center',
          opacity: 1,
          rotation: 0,
          duration: 3.5,
          animation: 'slideUp',
          transition: 'none'
        }
      ]
    },
    {
      id: 'tpl_subscribe_cta',
      category: 'YouTube',
      name: '🔔 Subscribe & Bell CTA',
      clips: [
        {
          type: 'motion',
          name: 'Subscribe Pill',
          shapeType: 'roundRect',
          x: 640, y: 580, width: 380, height: 74,
          color: '#e11d48',
          opacity: 1,
          rotation: 0,
          duration: 3.0,
          animation: 'slideUp',
          transition: 'none'
        },
        {
          type: 'text',
          name: 'Subscribe Label',
          text: '🔔 SUBSCRIBE NOW',
          x: 640, y: 580, width: 340, height: 48,
          fontSize: 30,
          color: '#ffffff',
          fontFamily: 'sans-serif',
          align: 'center',
          opacity: 1,
          rotation: 0,
          duration: 3.0,
          animation: 'pulse',
          transition: 'none'
        }
      ]
    },
    {
      id: 'tpl_lower_third',
      category: 'Broadcast',
      name: '🎙️ Speaker Lower Third',
      clips: [
        {
          type: 'motion',
          name: 'Lower Third Bar',
          shapeType: 'rect',
          x: 280, y: 610, width: 420, height: 76,
          color: '#1e293b',
          opacity: 0.92,
          rotation: 0,
          duration: 4.0,
          animation: 'slideLeft',
          transition: 'none'
        },
        {
          type: 'text',
          name: 'Speaker Name',
          text: 'CREATOR STUDIO • PRO',
          x: 280, y: 610, width: 390, height: 44,
          fontSize: 24,
          color: '#38bdf8',
          fontFamily: 'sans-serif',
          align: 'center',
          opacity: 1,
          rotation: 0,
          duration: 4.0,
          animation: 'fadeIn',
          transition: 'none'
        }
      ]
    },
    {
      id: 'tpl_cinematic_intro',
      category: 'Intro / Outro',
      name: '🎬 Cinematic Intro Card',
      clips: [
        {
          type: 'motion',
          name: 'Intro Backdrop',
          shapeType: 'rect',
          x: 640, y: 360, width: 1280, height: 720,
          color: '#0f172a',
          opacity: 1,
          rotation: 0,
          duration: 3.0,
          animation: 'fadeIn',
          transition: 'crossfade'
        },
        {
          type: 'text',
          name: 'Intro Main Title',
          text: 'CHAPTER 01: THE BEGINNING',
          x: 640, y: 360, width: 800, height: 70,
          fontSize: 46,
          color: '#f8fafc',
          fontFamily: 'Georgia, serif',
          align: 'center',
          opacity: 1,
          rotation: 0,
          duration: 3.0,
          animation: 'zoomIn',
          transition: 'crossfade'
        }
      ]
    },
    {
      id: 'tpl_callout_badge',
      category: 'Callout',
      name: '💡 Highlight Callout Badge',
      clips: [
        {
          type: 'motion',
          name: 'Callout Circle',
          shapeType: 'circle',
          x: 960, y: 200, width: 180, height: 180,
          color: '#0d9488',
          opacity: 0.95,
          rotation: 0,
          duration: 2.5,
          animation: 'float',
          transition: 'pop'
        },
        {
          type: 'text',
          name: 'Callout Text',
          text: 'NEW!',
          x: 960, y: 200, width: 140, height: 50,
          fontSize: 36,
          color: '#ffffff',
          fontFamily: 'Impact, sans-serif',
          align: 'center',
          opacity: 1,
          rotation: -8,
          duration: 2.5,
          animation: 'pulse',
          transition: 'none'
        }
      ]
    },
    {
      id: 'tpl_outro_thanks',
      category: 'Intro / Outro',
      name: '👋 Thanks For Watching Outro',
      clips: [
        {
          type: 'motion',
          name: 'Outro Card',
          shapeType: 'roundRect',
          x: 640, y: 360, width: 760, height: 220,
          color: '#1e1b4b',
          opacity: 0.95,
          rotation: 0,
          duration: 4.0,
          animation: 'fadeIn',
          transition: 'crossfade'
        },
        {
          type: 'text',
          name: 'Outro Message',
          text: 'THANKS FOR WATCHING!',
          x: 640, y: 360, width: 700, height: 64,
          fontSize: 42,
          color: '#a5b4fc',
          fontFamily: 'sans-serif',
          align: 'center',
          opacity: 1,
          rotation: 0,
          duration: 4.0,
          animation: 'slideUp',
          transition: 'none'
        }
      ]
    }
  ];

  function getAllTemplates(customTemplates = []) {
    return [...BUILTIN_TEMPLATES, ...customTemplates];
  }

  return {
    BUILTIN_TEMPLATES,
    getAllTemplates
  };
})();