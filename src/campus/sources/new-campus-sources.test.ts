import { describe, expect, it } from 'vitest';
import { parse12thManScheduleHtml } from '@/campus/sources/aggie-athletics.ts';
import { parseDestinationBryanHtml } from '@/campus/sources/destination-bryan.ts';
import { parseRssFeed } from '@/campus/sources/local-press.ts';
import { is12thManRewardsEligible, isRecNoise, isStaffOrDegreeFiller } from '@/campus/classify.ts';

describe('Aggie Athletics 12thman.com JSON-LD parser', () => {
  const mbb = {
    slug: 'mens-basketball',
    label: "Men's Basketball",
    homeVenue: 'Reed Arena',
    homeCoords: [30.6054, -96.3461] as [number, number],
  };

  it('flags home games at College Station as 12th Man Rewards eligible without inventing points', () => {
    const nowMs = Date.parse('2026-12-19T18:00:00.000Z');
    const html = `<script type="application/ld+json">${JSON.stringify({
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@id': 'https://12thman.com/sports/mens-basketball/schedule#/schema/event/14',
          '@type': 'Event',
          name: 'Texas A&M vs. North Florida',
          startDate: '2026-12-21T19:00:00.000000Z',
          eventStatus: 'EventScheduled',
          eventSchedule: { startDate: '2026-12-21', startTime: '13:00:00' },
          location: { name: 'College Station' },
        },
        {
          '@id': 'https://12thman.com/sports/mens-basketball/schedule#/schema/event/15',
          '@type': 'Event',
          name: 'Texas A&M at Missouri',
          startDate: '2027-01-06T02:00:00.000000Z',
          eventStatus: 'EventScheduled',
          eventSchedule: { startDate: '2027-01-05', startTime: '20:00:00' },
          location: { name: 'Columbia, Mo.' },
        },
        {
          '@id': 'https://12thman.com/sports/mens-basketball/schedule#/schema/event/99',
          '@type': 'Event',
          name: 'Texas A&M vs. Far Future',
          startDate: '2027-06-01T00:00:00.000000Z',
          location: { name: 'College Station' },
        },
      ],
    })}</script>`;

    const items = parse12thManScheduleHtml(html, mbb, nowMs, nowMs + 90 * 86_400_000);
    expect(items).toHaveLength(2);
    expect(items[0]?.title).toBe("Aggie Men's Basketball: vs. North Florida");
    expect(items[0]?.tags).toContain('12th Man Rewards');
    expect(items[0]?.campus?.coordinates).toEqual([30.6054, -96.3461]);
    expect(items[0]?.summary).toMatch(/12th Man app/);
    expect(items[0]?.summary).not.toMatch(/\b\d+\s*points?\b/i);
    expect(items[1]?.tags).not.toContain('12th Man Rewards');
    expect(items[1]?.campus?.coordinates).toBeNull();
  });
});

describe('Destination Bryan HTML parser', () => {
  it('extracts upcoming Bryan events and skips fitness filler', () => {
    const html = `
      <div class="card__inner bg--light">
        <a href="https://www.destinationbryan.com/events/moonlit-bazaar/"
           data-dms-partner-id="123"
           data-dms-partner-name="Moonlit Bazaar"
           data-dms-category-name="Markets &amp; Shopping"></a>
        <span class="card__region">Historic Downtown Bryan</span>
        <span class="card__address">200 S Main St, Bryan, TX 77803</span>
        <span class="card__date-heading">December 20</span>
      </div>
      <div class="card__inner bg--light">
        <a href="https://www.destinationbryan.com/events/yoga-at-lake-walk/"
           data-dms-partner-id="456"
           data-dms-partner-name="Yoga at Lake Walk"
           data-dms-category-name="Wellness"></a>
        <span class="card__date-heading">December 21</span>
      </div>
    `;
    const items = parseDestinationBryanHtml(html, '2026-12-19T18:00:00.000Z');
    expect(items).toHaveLength(1);
    expect(items[0]?.title).toBe('Moonlit Bazaar');
    expect(items[0]?.campus?.location).toContain('Historic Downtown Bryan');
    expect(items[0]?.occurredAt).toBe('2026-12-20T06:00:00.000Z');
  });

  it('handles December -> January year rollover', () => {
    const html = `
      <div class="card__inner">
        <a href="https://www.destinationbryan.com/events/first-friday/"
           data-dms-partner-id="789"
           data-dms-partner-name="First Friday Downtown"
           data-dms-category-name="Arts"></a>
        <span class="card__date-heading">January 2</span>
      </div>
    `;
    const items = parseDestinationBryanHtml(html, '2026-12-19T18:00:00.000Z');
    expect(items[0]?.occurredAt?.startsWith('2027-01-02')).toBe(true);
  });
});

describe('Local press RSS event extractor', () => {
  it('keeps only event announcements, drops recaps/galleries/articles, and scrubs emails', () => {
    const xml = `<rss><channel>
      <item><title><![CDATA[GALLERY: Men's Basketball vs. Holy Cross]]></title><link>https://thebatt.com/g1</link></item>
      <item><title><![CDATA[No. 23 Aggies survive Crusaders at Reed Arena]]></title><link>https://thebatt.com/recap1</link><description>Game recap from Saturday.</description></item>
      <item>
        <title><![CDATA[Downtown Bryan watch party scheduled for Saturday]]></title>
        <link>https://thebatt.com/ev1</link>
        <description><![CDATA[Join us at the upcoming watch party in Downtown Bryan. Contact tips@example.org for details.]]></description>
        <pubDate>Sat, 19 Dec 2026 15:00:00 GMT</pubDate>
      </item>
    </channel></rss>`;
    const parsed = parseRssFeed(xml, {
      source: 'the-battalion',
      sourceLabel: 'The Battalion',
      url: 'https://thebatt.com/feed/',
    });
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.title).toContain('watch party');
    expect(parsed[0]?.summary).not.toContain('@');
    expect(parsed[0]?.tags).toContain('bryan');
  });
});

describe('Noise filters and 12th Man detection', () => {
  it('filters Rec facility filler and off-campus travel club meets while keeping intramurals and Aggie games', () => {
    expect(isRecNoise('Pool Access Only', '', 'Department of Rec Sports', null)).toBe(true);
    expect(isRecNoise('Bowling - GCLVI and CSO', '', 'Rec Sports', 'Las Vegas, NV')).toBe(true);
    expect(isRecNoise('Powerlifting - Cougar Classic', '', 'Rec Sports', 'Houston, TX')).toBe(true);
    expect(isRecNoise('Intramural Pickleball League Registration', '', 'Rec Sports', null, ['IM'])).toBe(false);
    expect(isRecNoise("Aggie Men's Basketball: vs Auburn", '', 'Aggie Athletics', 'Reed Arena')).toBe(false);
  });

  it('identifies HR/faculty/degree filler and 12th Man eligibility', () => {
    expect(isStaffOrDegreeFiller('New Supervisor Bootcamp', '', 'Human Resources and Organizational Effectiveness')).toBe(true);
    expect(isStaffOrDegreeFiller('Flex Online MBA Virtual Information Session', '', 'Mays Business School')).toBe(true);
    expect(isStaffOrDegreeFiller('Engineering Career Fair - Day 3', '', 'Career Center')).toBe(false);
    expect(is12thManRewardsEligible(['12th Man Rewards'], 'Texas A&M Athletics', 'Reed Arena', 'vs Auburn')).toBe(true);
    expect(is12thManRewardsEligible(['Away Game'], 'Texas A&M Athletics', 'Mizzou Arena, Columbia, MO', 'at Missouri')).toBe(false);
  });
});
