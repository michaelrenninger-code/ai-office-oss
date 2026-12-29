import type { DemoProjects } from './types.js';

export const enProjects: DemoProjects = {
  sf: {
    company: 'Demo Prospect 10',
    domain: 'sf-express',
    person: {
      name: 'Demo Person 153',
      mailbox: 'kevin.liang',
      jobTitle: 'Operations Digitalisation Manager, South China',
    },
    message:
      "Hello, this is Demo Prospect 10's South China operations centre. Inspection records and incident tickets for our 300+ outlets still move through spreadsheets and group chats, and regional managers can't see the whole picture. We'd like to know whether Loomstack can be deployed privately in our own data centre and connected to our existing single sign-on. I'm presenting a plan to the regional head next month, so a call this week would be great.",
  },
  hworld: {
    company: {
      name: 'Demo Company 26',
      domain: 'h-world',
      website: 'https://demo-411da8a6a8.example',
      linkedin: 'https://demo-cd360bcc17.example',
      description:
        "Demo Company 26 runs more than ten hotel brands, including Hanting, JI Hotel and Orange, with over 9,000 hotels in China, most of them franchised.\n\nIts IT department plans to bring store inspections, maintenance tickets and franchisee collaboration from three SaaS tools onto one platform of its own:\n\n- **Inspections**: area supervisors check each hotel against its brand standard, photograph issues and follow the fixes;\n- **Maintenance tickets**: a hotel's repair request goes to the nearest contractor automatically and is measured against its deadline;\n- **Franchisee collaboration**: franchisees see their hotels' inspection scores and ticket progress in a portal.\n\nIt must be deployed privately on Demo Hospitality's own cloud as a cluster, keep audit logs for three years, and sign people in through the membership system's identity service. Phase one covers 2,000 hotels in East China, followed by regional waves.",
      address: 'Demo address, Test City',
    },
    people: [
      { name: 'Demo Person 154', mailbox: 'chen.lu', jobTitle: 'IT Director' },
      {
        name: 'Demo Person 155',
        mailbox: 'howard.cheng',
        jobTitle: 'Head of Data Platform',
      },
      {
        name: 'Demo Person 156',
        mailbox: 'joy.shao',
        jobTitle: 'Procurement Manager',
      },
    ],
    message:
      "We saw your demo at the digital hospitality expo in Shanghai and were impressed.\n\nWe have more than 9,000 hotels, and inspections, maintenance tickets and franchisee communication are spread across three systems, so supervisors, hotels and contractors switch between them all day and head office can't see the whole picture. We want to see whether one platform can cover them.\n\nOur baseline: private deployment, complete audit logs, and sign-in through our membership system's identity service. If possible, we'd like to start with a requirements session; Demo Person 155, our data platform lead, would join me.",
    deal: 'Store operations and ticketing platform (Enterprise)',
    leadTask: {
      name: 'Book the requirements session',
      result:
        "Booked the requirements session with Demo Person 154 at Demo Hospitality's Shanghai head office next Tuesday; Demo Person 155 will join.\n\nDemo Person 201 will list the systems used today for inspections, maintenance tickets and franchisee repair requests, and we will bring chain hospitality case studies and the architecture for private deployment.",
    },
    discovery: {
      heading: 'Discovery session',
      body: 'Mapped inspections, maintenance tickets and franchisee repair requests with Demo Person 154 and Demo Person 155; phase one covers 2,000 stores in East China, needs single sign-on with the membership system, and keeps audit logs for 3 years.',
    },
    poc: {
      heading: 'Proof of concept',
      body: "Demonstrated ticket flows and cluster deployment in Demo Hospitality's test environment; Demo Person 155 confirmed the performance. Demo Person 154 would like room on the first-year price and will bring Demo Person 156 from procurement to the next review.",
    },
    quoteSent: {
      heading: 'Quotation sent',
      body: 'Sent the Enterprise quotation with three years of support, RMB 720,000 in total; Demo Person 154 will go through it with procurement at the solution review.',
    },
    review: 'Solution review meeting',
    reviewDescription:
      "Review the solution and the quotation with Demo Person 154, Demo Person 155 and Demo Person 156.\n\n**To settle**\n- Phase one scope: inspections, maintenance tickets and the franchisee portal for 2,000 hotels in East China;\n- Rollout timing: the POC conclusion, the pilot region and the dates of the full rollout;\n- Commercial terms: the first-year discount (in approval), whether the three years of support go into the main contract, and the payment schedule.\n\n**After**\nWrite the review's conclusions and the material still owed into the result, and note the steps of Demo Person 156's procurement process.",
    approval: {
      name: 'Demo Hospitality Enterprise first-year 15% discount',
      description:
        "Demo Hospitality's store operations and ticketing platform: Enterprise plus three years of support, RMB 720,000 in total. We ask for 15% off Enterprise in the first year.\n\n**Background**\nThe customer has more than 9,000 hotels; phase one covers 2,000 in East China, the POC has passed, and the rollout will continue region by region, so the long-term value is large.\n\n**Why**\n- Demo Person 156 in procurement has made clear the first-year budget is capped, so the quotation must come down to enter procurement;\n- the customer will put three years of support into the main contract, so the three-year revenue barely changes;\n- winning Demo Hospitality gives us a reference account in hospitality.\n\nThe discount applies only to the first-year Enterprise licence; support and later expansion are at list price.",
    },
    mention:
      "@{{name}} I'm inclined to approve the 15% for Demo Hospitality, as long as the three years of support go into the main contract. Can you confirm the customer will accept that?",
  },
  gac: {
    company: {
      name: 'Demo Company 27',
      domain: 'gac',
      website: 'https://demo-8bf61622d2.example',
      linkedin:
        'https://demo-995afd0500.example',
      description:
        "Demo Company 27's digital department leads a dealer collaboration platform for the more than 1,000 dealers of the group's passenger car brands.\n\nLead distribution, vehicle stock transfers and after-sales service tickets each run in a different system today, so dealers log in to several back offices and the group cannot see each dealer's stock and lead conversion as it happens. The platform brings the three together behind one entry point for dealers.\n\nIt must run on a domestic database as a cluster and meet the group's data security rules; the contract is in legal review, paid in 30-40-30 instalments.",
      address: 'Demo address, Test City',
    },
    people: [
      {
        name: 'Demo Person 157',
        mailbox: 'victor.feng',
        jobTitle: 'Head of Digital',
      },
      { name: 'Demo Person 158', mailbox: 'linda.mo', jobTitle: 'Legal Manager' },
    ],
    deal: 'Dealer collaboration platform (Enterprise)',
    alignment: {
      heading: 'Contract terms alignment',
      body: 'Went through the contract clause by clause with Demo Person 157 and Demo Person 158: payment in three instalments, the balance 60 days after acceptance (approval submitted); legal wants a data security clause added, and we promised a revised draft within three working days.',
    },
    legal: {
      heading: 'Legal feedback',
      body: 'Demo Person 158 replied to the revised draft: the data security clause is accepted, but she wants the liquidated damages cap raised from 5% to 10%, which we need to assess internally.',
    },
    signing: 'Push the contract signature',
    followLegal: 'Follow up the liquidated damages clause',
    approval: {
      name: 'GAC balance on 60-day terms',
      description:
        "GAC's dealer collaboration platform, an Enterprise contract of RMB 1,200,000, paid 30-40-30: 30% on signing, 40% at go-live, 30% on acceptance.\n\nThe customer's finance process pays the balance 60 days after acceptance, beyond our standard 30 days.\n\n**Risk**\n- 30% is paid as soon as the contract is signed, so the collection risk is contained;\n- the customer is a large state-owned group with a good payment record;\n- the balance is RMB 360,000, so 30 more days has little effect on cash flow.\n\nWe recommend approving, with the acceptance criteria and the acceptance deadline written into the contract so acceptance cannot drag on.",
      comment:
        'Approved at 60 days with at least 30% on signing; please write the acceptance criteria into the contract.',
    },
    note: "The customer wants the damages cap at 10%. I'd rather hold 5% and offer an extra year of upgrades in exchange. Thoughts?",
    reply:
      "Agreed, hold 5%. I'll join you tomorrow when we meet Victor about the signature; bring the upgrade offer.",
  },
  newHope: {
    company: {
      name: 'Demo Company 28',
      domain: 'newhope',
      website: 'https://demo-e4bd07028d.example',
      linkedin:
        'https://demo-3c586cc703.example',
      description:
        'Demo Company 28 is an agriculture and food company with many livestock farms and feed mills.\n\nThis year its information centre launched a farm inspection system on Loomstack Professional: the first 12 farms went live within three weeks, the inspection submission rate holds above 90%, and farm managers find it much easier than the paper forms.\n\nBuilding on that, the information centre plans to bring feed mill quality checks and equipment inspections onto the same platform, linking quality data with the farms. Quality requirement interviews are under way and a renewal and expansion proposal is being prepared.',
      address: 'Demo address, Test City',
    },
    people: [
      {
        name: 'Demo Person 159',
        mailbox: 'laura.zhong',
        jobTitle: 'Director of Information Centre',
      },
      {
        name: 'Demo Person 160',
        mailbox: 'frank.tang',
        jobTitle: 'Digital Project Manager',
      },
    ],
    deal: 'Farm inspection system (Professional)',
    expansion: 'Feed mill quality check extension (Professional)',
    kickoff: {
      heading: 'Project kickoff',
      body: 'Agreed the rollout with Demo Person 159 and Demo Person 160: 12 farms first, inspection forms and incident reporting live within three weeks; Frank drives adoption internally.',
    },
    training: {
      heading: 'Go-live training',
      body: 'Ran two sessions for farm managers; 92% of inspections were submitted in the first week. Demo Person 159 would like feed mill quality checks on the same platform.',
    },
    interview: 'Quality check requirements interview',
    renewal: 'Prepare the New Hope renewal and extension plan',
  },
  chats: [
    {
      title: 'Negotiating the Demo Hospitality discount',
      messages: [
        {
          role: 'user',
          text: 'Demo Person 154 will raise the first-year price again at the Demo Hospitality review coming up. How should I handle it?',
        },
        {
          role: 'assistant',
          text: "From the deal's record, I'd prepare this way:\n\n1. **Value before price**: open with Demo Person 155 presenting the proof of concept (performance and cluster deployment both verified), so Demo Person 156 from procurement accepts the solution first.\n2. **The discount isn't approved yet, so don't promise 15%**: say \"we're working on the first-year price internally, provided phase one and the three years of support are agreed together\".\n3. **Trade the discount for three years of support**: Daniel Brooks commented on the deal that he leans towards approving 15% if the three years of support go into the main contract, which makes a natural exchange.\n4. **Bring two quotations**: list price, and 15% off with three years of support, so procurement chooses between them rather than shopping around.\n\nShall I turn this into an agenda in the task's description?",
        },
        {
          role: 'user',
          text: "It's Demo Person 156's first meeting. What will she care about?",
        },
        {
          role: 'assistant',
          text: "Procurement usually cares about three things: **total price and payment**, **comparable quotes**, and **contract risk**. Prepare:\n\n- a clear breakdown: licence, implementation and three years of support;\n- a case from a chain of a similar size, to support the price;\n- the standard contract, sent to her in advance.\n\nShe isn't among the deal's contacts yet; the AI follow-up proposes adding her as an influencer, which you can accept with the deal's suggestion.",
        },
      ],
    },
    {
      title: "This month's forecast",
      messages: [
        { role: 'user', text: 'How much can I close this month?' },
        {
          role: 'assistant',
          text: "From your opportunities and their expected close dates:\n\n| Opportunity | Stage | Amount | Expected close |\n| --- | --- | --- | --- |\n| GAC dealer collaboration platform | Negotiation | RMB 1.2M | in 12 days |\n| Demo Hospitality store operations platform | Proposal | RMB 680K | in 25 days |\n\n- **Commit**: GAC, RMB 1.2M. The payment terms are approved; only the damages clause and the signature remain.\n- **Best case**: with Demo Hospitality, RMB 1.88M; but Demo Hospitality is still at proposal with the discount undecided, so closing it this month is unlikely.\n\nFocus on GAC's signature first: the task to push it is a day overdue.",
        },
      ],
    },
    {
      title: 'Signing email to Demo Person 157',
      messages: [
        {
          role: 'user',
          text: 'Draft an email to Demo Person 157 at GAC to move the contract to signature. We hold the damages cap at 5% and can add an extra year of upgrades.',
        },
        {
          role: 'assistant',
          text: "**Subject**: Signing the dealer collaboration platform contract\n\nDear Victor,\n\nThank you and Linda for your careful review of the contract over the past two weeks. The data security clause has been revised as you asked.\n\nOn the liquidated damages, we propose keeping the cap at 5% of the contract value, the standard we apply to every enterprise customer. As a sign of our commitment, we will add **an extra year of upgrades** on top of the first, so the platform receives new versions for two years.\n\nIf this works for you, we would like to sign this week, at a time that suits you.\n\nBest regards\n\n---\n\nShall I save it as an email task on the deal, or open it in your mailbox's composer?",
        },
      ],
    },
    {
      title: 'Following up the Demo Prospect 10 lead',
      messages: [
        {
          role: 'user',
          text: 'Is the new Demo Prospect 10 lead worth following up?',
        },
        {
          role: 'assistant',
          text: "Yes, and quickly. The AI follow-up graded it **A, follow up**:\n\n- Demo Person 153 runs operations digitalisation for 300+ outlets in South China and presents a plan to the regional head next month;\n- he asks for private deployment and single sign-on, both Enterprise strengths;\n- a successful pilot in South China could spread to other regions.\n\nThe AI has drafted a reply proposing a call on Wednesday or Thursday afternoon. Check it in your inbox's AI suggestions and send it from there.",
        },
      ],
    },
  ],
  signals: [
    {
      company: 'gac',
      type: 'business',
      title:
        'Demo Company 27 plans to buy part of a vehicle joint venture held by FAW through a share issue, a major asset restructuring',
      summary:
        'Demo Company 27 signed a letter of intent with China FAW to buy part of the equity FAW holds in a vehicle joint venture by issuing shares and raising matching funds, expected to be a major asset restructuring and a related-party transaction.',
      occurredOn: '2026-09-14',
      foundDaysAgo: 2,
      status: 'new',
      sources: [
        {
          title:
            'Demo Company 27 announcement: planned share-issue purchase of FAW-held joint venture equity (in Chinese)',
          url: 'https://demo-2ad0cc4f5b.example',
          site: 'Baidu',
        },
        {
          title:
            'Demo Company 27 (601238.SH): planned major asset restructuring, A shares suspended from September 14 (in Chinese)',
          url: 'https://demo-637657ceed.example',
          site: 'Baidu',
        },
        {
          title:
            'Trading suspended this morning, announcement responds (in Chinese)',
          url: 'https://demo-928895e246.example',
          site: 'Sohu',
        },
      ],
    },
    // The other companies' (by their index in `companies`): 0 Shanghai
    // Electric, 2 Demo Company 04, 4 XJTLU, 5 XGIMI, 6 NARI,
    // 7 Guangzhou Restaurant.
    {
      company: 6,
      type: 'business',
      title:
        "NARI wins in State Grid Fujian's fourth public materials tender of 2026",
      summary:
        'NARI is one of the 119 winning suppliers of the tender, worth about RMB 240 million in all, covering equipment monitoring systems and smart substation auxiliary systems among others.',
      occurredOn: '2026-10-14',
      foundDaysAgo: 1,
      status: 'new',
      sources: [
        {
          title:
            "NARI and 118 other suppliers win State Grid Fujian's materials tender (in Chinese)",
          url: 'https://demo-bff4815573.example',
          site: 'ZAKER',
        },
      ],
    },
    {
      company: 6,
      type: 'business',
      title: 'NARI applies for a patent on data exchange for power systems',
      summary:
        'NARI and its subsidiaries applied for a patent on a data exchange method, storage medium and device for power systems, which simplifies the data exchange path.',
      occurredOn: '2026-10-10',
      foundDaysAgo: 4,
      status: 'new',
      sources: [
        {
          title:
            'NARI applies for a patent on data exchange for power systems (in Chinese)',
          url: 'https://demo-28a9cf0f05.example',
          site: 'NetEase',
        },
      ],
    },
    {
      company: 0,
      type: 'risk',
      title:
        "A Demo Company 02 subsidiary's major lawsuit closes as withdrawn by the plaintiff",
      summary:
        'Demo Company 02 announced that the major lawsuit involving its subsidiary Demo Company 02 Communication Technology has been closed as withdrawn by the plaintiff.',
      occurredOn: '2026-10-14',
      foundDaysAgo: 1,
      status: 'new',
      sources: [
        {
          title:
            "Demo Company 02: progress announcement on a subsidiary's major lawsuit (in Chinese)",
          url: 'https://demo-23ea48e419.example',
          site: 'Sina Finance',
        },
        {
          title: 'Demo Company 02 Group 601727 (in Chinese)',
          url: 'https://demo-a246d9e5a8.example',
          site: 'Shanghai Stock Exchange',
        },
      ],
    },
    {
      company: 5,
      type: 'business',
      title:
        "XGIMI's shareholders approve its 2026 stock option incentive plan",
      summary:
        "XGIMI's extraordinary general meeting of 13 October 2026 approved its 2026 stock option incentive plan and the related assessment rules.",
      occurredOn: '2026-10-13',
      foundDaysAgo: 2,
      status: 'new',
      sources: [
        {
          title:
            "XGIMI publishes its 2026 first extraordinary general meeting's resolutions (in Chinese)",
          url: 'https://demo-c2125d2c5b.example',
          site: 'Stockstar',
        },
        {
          title:
            "XGIMI publishes its 2026 first extraordinary general meeting's resolutions (in Chinese)",
          url: 'https://demo-c1f167ace6.example',
          site: 'Sohu',
        },
      ],
    },
    {
      company: 7,
      type: 'funding',
      title:
        "Guangzhou Restaurant's convertible bond issue passes the Shanghai Stock Exchange's review",
      summary:
        "The Shanghai Stock Exchange's listing committee approved Guangzhou Restaurant's application to issue convertible bonds to unspecified investors; the issue still needs the CSRC's registration.",
      occurredOn: '2026-10-14',
      foundDaysAgo: 1,
      status: 'new',
      sources: [
        {
          title:
            "Guangzhou Restaurant: its convertible bond application passes the Shanghai Stock Exchange's listing committee (in Chinese)",
          url: 'https://demo-39556c5fce.example',
          site: 'Sohu',
        },
        {
          title:
            "Guangzhou Restaurant discloses the exchange's approval of its convertible bond application (in Chinese)",
          url: 'https://demo-e714f809be.example',
          site: 'Toutiao',
        },
      ],
    },
    {
      company: 4,
      type: 'business',
      title: 'XJTLU holds its first Career Carnival',
      summary:
        'XJTLU held its first Career Carnival on 14 October 2026, with nearly 60 universities and nearly 150 companies taking part in further study and campus recruitment.',
      occurredOn: '2026-10-14',
      foundDaysAgo: 1,
      status: 'new',
      sources: [
        {
          title:
            'Invitation: XJTLU Career Carnival 2026, nearly 60 universities and 150 companies (in Chinese)',
          url: 'https://demo-9ec6d9c667.example',
          site: 'Sohu',
        },
      ],
    },
    {
      company: 4,
      type: 'business',
      title:
        "XJTLU's Technology and Innovation Support Center (TISC) is opened",
      summary:
        "China's National Intellectual Property Administration approved XJTLU as a Technology and Innovation Support Center of the second round, and the university joined the opening ceremony of Suzhou's approved centers on 19 September.",
      occurredOn: '2026-09-19',
      foundDaysAgo: 6,
      status: 'new',
      sources: [
        {
          title: "XJTLU's Intellectual Property Information Service Center",
          url: 'https://demo-d90a876c82.example',
          site: 'XJTLU',
        },
      ],
    },
    {
      company: 2,
      type: 'business',
      title:
        'Demo Company 04 provides the medical service for the 2026 China Open',
      summary:
        "Demo Company 04, the 2026 China Open's appointed medical service provider, completed several weeks of on-site medical support, its second year providing it for the tournament.",
      occurredOn: '2026-10-11',
      foundDaysAgo: 3,
      status: 'new',
      sources: [
        {
          title:
            'Demo Company 04 supports the 2026 China Open to international standards (in Chinese)',
          url: 'https://demo-820bc3dac3.example',
          site: 'CQN',
        },
      ],
    },
  ],
  ai: {
    sfLead: {
      recommendation: 'follow',
      grade: 'A',
      summary:
        'A large enterprise with a clear need for private deployment and single sign-on, a fit for Enterprise: worth following up at once.',
      brief:
        "Demo Person 153 runs operations digitalisation for Demo Prospect 10's 300+ outlets in South China, where inspections and incident tickets move through spreadsheets and group chats, and he presents a plan to the regional head next month. He asks for private deployment and single sign-on, both Enterprise strengths. SF is a leading logistics company; a successful pilot in South China could spread to other regions.",
      reasons: [
        'Scale: 300+ outlets and a regional-level plan, with room to roll out nationwide (original message)',
        'A clear need: inspections and incident tickets, private deployment and single sign-on (original message)',
        'Urgent: a plan due next month, a call wanted this week (original message)',
      ],
      edition: 'Enterprise',
      invalidReason: null,
      nextStep: {
        type: 'email',
        subject: 'Reply to Demo Person 153 and book a call this week',
        inDays: 0,
      },
      prep: [
        'A demo app for outlet inspections and incident tickets',
        'The private deployment architecture and the single sign-on (OIDC/SAML) setup',
        'A cluster deployment case from a large enterprise',
      ],
      questions: [
        'When is the regional presentation, and what will the regional head look for?',
        'Which protocol does the existing single sign-on use?',
        'Is phase one all of South China, or a few pilot outlets first?',
        'Which database and operating system does the data centre run?',
      ],
      opportunity: null,
      reviewInDays: null,
      changes: [],
      email: {
        subject: 'Your outlet inspection and incident ticket platform',
        body: "Dear Kevin,\n\nThank you for your message. Moving inspections and incident tickets for 300+ outlets from spreadsheets onto one platform is exactly what many Loomstack customers do: it deploys privately in your own data centre and connects to your existing single sign-on through OIDC or SAML.\n\nTo help you prepare the regional presentation, could we have a 30-minute call on Wednesday or Thursday afternoon this week? I'd like to understand the outlets, your single sign-on and the data centre, and I can show a sample inspection ticket app.\n\nWhich time suits you?\n\nLoomstack Sales",
      },
      enrich: [
        {
          field: 'industry',
          value: 'logistics',
          source: 'https://demo-ff9a538d8f.example',
          current: null,
        },
        {
          field: 'employees',
          value: '5000+',
          source: 'https://demo-ff9a538d8f.example',
          current: null,
        },
        {
          field: 'website',
          value: 'https://demo-ff9a538d8f.example',
          source: 'https://demo-ff9a538d8f.example',
          current: null,
        },
      ],
    },
    hworldLead: {
      recommendation: 'convert',
      grade: 'A',
      summary:
        'Need, scale, budget and the decision maker are all clear: convert it and open an Enterprise opportunity.',
      brief:
        "Demo Person 154 is Demo Hospitality's IT Director. The two calls after the expo confirmed inspections, maintenance tickets and franchisee repairs, phase one for 2,000 stores in East China, with private deployment and audit logs, within the annual budget. He decides himself; Demo Person 155 evaluates the technology.",
      reasons: [
        'The decision maker is involved: Demo Person 154 is IT Director (original message, discovery session)',
        'A clear phase one: 2,000 stores in East China, three lines of business (discovery session)',
        'Private deployment, audit logs and clustering point to Enterprise (discovery session)',
      ],
      edition: 'Enterprise',
      invalidReason: null,
      nextStep: null,
      prep: [],
      questions: [],
      opportunity: {
        name: 'Store operations and ticketing platform (Enterprise)',
        amount: 680000,
      },
      reviewInDays: null,
      changes: [],
      email: null,
      enrich: [],
    },
    hworldDeal: {
      recommendation: 'advance',
      confidence: 'medium',
      stage: 'negotiation',
      summary:
        'The quotation is out, the proof of concept passed and the discount is in approval: move it to negotiation.',
      brief:
        "Demo Person 155 confirmed the proof of concept and the cluster load test, and the quotation (Enterprise with three years of support, RMB 720,000) went to Demo Person 154 two days ago. Last night on WhatsApp Demo Person 154 confirmed the review wants us to present remotely, said Demo Person 156 from procurement will join, and asked for the support SLA before the meeting. The 15% discount approval is still with Daniel Brooks, and whether the three years of support go into the main contract is not yet agreed with the customer. Before the meeting, prepare the comparison and the SLA; at it, find out what Demo Person 156 compares against and procurement's next steps.",
      reasons: [
        'Demo Person 154 confirmed last night that the review wants us to present remotely, and asked for the support SLA (WhatsApp)',
        'The proof of concept and the load test passed; Demo Person 155 confirmed the performance (proof of concept, WhatsApp)',
        'The quotation for Enterprise with three years of support is out and under internal review (quotation sent)',
      ],
      risks: [
        'Do not promise 15% before the approval is decided (approval)',
        'Demo Person 156 will compare prices; what against is unknown (WhatsApp)',
        'The three years of support in the main contract are not yet agreed with the customer',
      ],
      nextStep: {
        type: 'task',
        subject: 'Confirm the commercial terms after the solution review',
        inDays: 1,
      },
      prep: [
        'A comparison with the other options',
        'The SLA for the three years of support',
        'How we join remotely and who presents what',
      ],
      questions: [
        'Which platforms or in-house options is Demo Person 156 comparing?',
        'Can the three years of support go into the main contract?',
        'What steps are left in procurement and contracting?',
      ],
      email: null,
      updates: [
        {
          field: 'amount',
          value: '720000',
          reason:
            'The quotation is Enterprise with three years of support, RMB 720,000 (quotation sent)',
          current: '680000',
        },
      ],
      pauseReason: null,
      resumeInDays: null,
      lostReason: null,
      revisitInDays: null,
      changes: [
        'Demo Person 154 asked for the SLA before the review and for us to present remotely; the preparation follows (WhatsApp)',
        'From proposal to negotiation: the quotation is out and the discount in approval',
        'The discount approval is still pending; confidence stays medium',
      ],
      approvals: [
        {
          topic: 'contractTerms',
          name: 'Demo Hospitality: three years of support in the main contract',
          description:
            'The quotation is Enterprise with three years of support, and the review will discuss the support; the standard is one year of upgrades, with services quoted per project. Three years in the main contract lock in long-term revenue and justify the 15% first-year discount.',
        },
      ],
      terms: [
        {
          topic: 'discount',
          term: '15% off Enterprise in the first year',
          status: 'pending',
          approval: 'Demo Hospitality Enterprise first-year 15% discount',
        },
        {
          topic: 'contractTerms',
          term: 'Three years of support in the main contract',
          status: 'needed',
        },
      ],
      contacts: [
        {
          name: 'Demo Person 156',
          role: 'influencer',
          contactId: null,
          currentRole: null,
          jobTitle: 'Procurement Manager',
          phone: null,
          email: null,
          reason:
            'Procurement; will join the review and compare prices (WhatsApp)',
        },
      ],
    },
    hworldPrep: {
      summary:
        'Agree phase one scope and rollout timing at the review, and get procurement to accept the structure of the quotation.',
      brief:
        "After the discovery session and the proof of concept, Demo Person 155 confirmed the technology; two days ago the Enterprise quotation with three years of support went out, RMB 720,000. Demo Person 154 wants room on the first-year price, and the 15% discount approval is still with Daniel Brooks. It is Demo Person 156's first meeting.",
      people: [
        {
          name: 'Demo Person 154',
          note: 'IT Director, the decision maker; minds the first-year budget and timing',
        },
        {
          name: 'Demo Person 155',
          note: 'Head of Data Platform; confirmed performance and clustering in the proof of concept',
        },
        {
          name: 'Demo Person 156',
          note: 'Procurement Manager, first meeting; may ask for competing quotes',
        },
      ],
      company:
        'Demo Prospect 108',
      questions: [
        "How long do procurement's comparison and approval take?",
        'Can the three years of support go into the main contract?',
        'Is there a hard date for the 2,000 stores of phase one?',
      ],
      bring: [
        'Both quotations (list price / discount with three years of support)',
        'The cluster architecture and the audit log description',
        'A rollout case from a chain of a similar size',
      ],
      risks: [
        'The discount approval is not decided: do not promise 15% at the meeting',
        'Procurement may compare against other platforms',
      ],
      agenda: [
        'The proof of concept results (Demo Person 155)',
        'Phase one scope: 2,000 stores in East China, three lines of business',
        'Rollout plan and milestones',
        'Quotation structure and payment',
        'A date for the contract review',
      ],
    },
    gacDeal: {
      recommendation: 'continue',
      confidence: 'high',
      stage: null,
      summary:
        'The customer is discussing contract terms: align payment and data security first, then push the signature.',
      brief:
        "Demo Person 157 confirmed Enterprise with cluster deployment; the customer's finance team pays the balance 60 days after acceptance, and Demo Person 158 in legal wants a data security clause added. Both need agreeing before signature.",
      reasons: [
        'The decision maker Demo Person 157 confirmed the solution (email)',
        'Legal is reviewing the contract, so signature is under way (email)',
      ],
      risks: [
        '60-day terms are beyond the standard and need approval',
        'A slow data security clause would delay the signature',
      ],
      nextStep: {
        type: 'task',
        subject: 'Contract terms alignment',
        inDays: 1,
      },
      prep: ['A revised data security clause', 'An instalment payment plan'],
      questions: [
        'Who confirms the acceptance criteria?',
        "How long is legal's review?",
      ],
      email: null,
      updates: [],
      pauseReason: null,
      resumeInDays: null,
      lostReason: null,
      revisitInDays: null,
      changes: [],
      approvals: [
        {
          topic: 'paymentTerms',
          name: 'GAC balance on 60-day terms',
          description:
            "The customer's finance process pays 60 days after acceptance, beyond the 30-day standard; 30% is paid on signing, so the collection risk is contained.",
        },
      ],
      terms: [
        {
          topic: 'paymentTerms',
          term: 'Balance paid 60 days after acceptance',
          status: 'needed',
        },
      ],
      contacts: [],
    },
    newHopeExpansion: {
      recommendation: 'pause',
      confidence: 'low',
      stage: null,
      summary:
        'The extension is still an intention: pause it until the feed mills have a budget.',
      brief:
        'The farm inspection system went live smoothly; Demo Person 159 mentioned feed mill quality checks on the same platform, with no scope or budget yet.',
      reasons: [
        'Only a spoken intention, with no scope or budget (go-live training)',
      ],
      risks: ['Quoting too early could weigh on the renewal'],
      nextStep: null,
      prep: [],
      questions: [],
      email: null,
      updates: [],
      pauseReason: 'waitingOnCustomer',
      resumeInDays: 30,
      lostReason: null,
      revisitInDays: null,
      changes: [],
      approvals: [],
      terms: [],
      contacts: [],
    },
    reviewDiscount: {
      recommendation: 'conditional',
      summary:
        'The case study is worth having, but 18% is well beyond the standard: approve with 15% as the limit.',
      asked:
        'Phase one is RMB 280,000 at 18% off: 8 points beyond the 10% limit, RMB 22,400 less. At 10% it would be 252,000, as asked 229,600, at 15% 238,000.',
      reasons: [
        'The customer will publish a manufacturing case study with us after go-live (approval description)',
        'About 200 reporting staff in the pilot factories, with room to grow (discovery call)',
        'No evidence of a competing quote so far (opportunity record)',
      ],
      together: null,
      precedents:
        'Discount approvals of the last six months were all capped at 15%; 18% is looser, and 15% keeps to the precedent.',
      risks: ['Without competing quotes, 18% lacks a reason'],
      missing: ['The form and timing of the joint case study'],
      conditions:
        'At most 15% off, with the form and timing of the joint case study written into the contract.',
      comment:
        'Approved up to 15%; please write the form and timing of the joint case study into the contract. If the customer insists on 18%, submit again with the competing quote.',
    },
    reviewContract: {
      recommendation: 'approve',
      summary:
        "The licence scope is within Professional's rights, and writing it down helps the integrator deliver: approve.",
      asked:
        'The integrator wants the contract to state the licence scope for applications delivered to end customers; Professional already allows building applications for clients, with no change to amount or collection.',
      reasons: [
        'A Professional licence already allows delivering applications to clients (editions and pricing)',
        'The integrator buys Professional per project; a written scope makes each project repeatable (company description)',
      ],
      together: null,
      precedents: 'No precedent.',
      risks: [
        'Loose wording could read as unlimited projects; limit it to a licence per project',
      ],
      missing: [],
      conditions: null,
      comment:
        "Approved. Please state in the contract that the licence is per project: one Professional licence for each end customer's project.",
    },
    reviewPayment: {
      recommendation: 'approve',
      summary:
        'A small expansion for an existing customer with a good payment record: 60-day terms can be approved.',
      asked:
        'An expansion of RMB 45,000, terms extended from the standard 30 days to 60: 30 more days outstanding on RMB 45,000.',
      reasons: [
        'Demo Company 03 is a signed customer that has paid on time (opportunity record)',
        'A small amount, so the collection risk is limited (opportunity amount)',
      ],
      together: null,
      precedents:
        'Earlier payment term approvals were capped at 60 days, as this one is.',
      risks: [],
      missing: ['The first invoice amount'],
      conditions: null,
      comment:
        'Approved at 60 days; please state the first invoice amount in the contract.',
    },
  },
};
