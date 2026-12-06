package com.k3bora.ultraquran;

import org.json.JSONException;
import org.json.JSONObject;

final class ReminderContent {
    static final int ADHKAR = 1;
    static final int HADITH = 2;
    static final int QURAN = 4;
    static final int ALL = ADHKAR | HADITH | QURAN;

    private static final String[] TITLES = {"ذكر ودعاء", "حديث نبوي", "آية من القرآن"};
    // Equal group lengths let the queue alternate between the enabled topics.
    private static final String[][][] TEXTS = {
        {
            {"سبحان الله العظيم، سبحان الله وبحمده.", "صحيح البخاري ٦٤٠٦"},
            {"لا حول ولا قوة إلا بالله.", "صحيح البخاري ٤٢٠٥"},
            {"سبحان الله، والحمد لله، ولا إله إلا الله، والله أكبر.", "صحيح مسلم ٢١٣٧"},
            {"اللهم إني أسألك الهدى والتقى والعفاف والغنى.", "صحيح مسلم ٢٧٢١"},
            {"ربنا آتنا في الدنيا حسنة وفي الآخرة حسنة وقنا عذاب النار.", "البقرة ٢٠١"},
            {"رب اشرح لي صدري ويسر لي أمري.", "طه ٢٥–٢٦"},
            {"رب زدني علمًا.", "طه ١١٤ · من الآية"},
            {"رب إني لما أنزلت إلي من خير فقير.", "القصص ٢٤ · من الآية"},
            {"لا إله إلا أنت سبحانك إني كنت من الظالمين.", "الأنبياء ٨٧ · من الآية"},
            {"ربنا لا تزغ قلوبنا بعد إذ هديتنا وهب لنا من لدنك رحمة إنك أنت الوهاب.", "آل عمران ٨"},
        },
        {
            {"إنما الأعمال بالنيات.", "صحيح البخاري ١ · من الحديث"},
            {"يسروا ولا تعسروا، وبشروا ولا تنفروا.", "صحيح البخاري ٦٩"},
            {"فليقل خيرًا أو ليصمت.", "صحيح البخاري ٦٠١٨ · من الحديث"},
            {"كل معروف صدقة.", "صحيح مسلم ١٠٠٥"},
            {"إن الله رفيق يحب الرفق.", "صحيح مسلم ٢٥٩٣ · من الحديث"},
            {"خيركم من تعلم القرآن وعلمه.", "صحيح البخاري ٥٠٢٧"},
            {"لا يؤمن أحدكم حتى يحب لأخيه ما يحب لنفسه.", "صحيح البخاري ١٣"},
            {"ليس الشديد بالصرعة، إنما الشديد الذي يملك نفسه عند الغضب.", "صحيح البخاري ٦١١٤"},
            {"والصلاة نور، والصدقة برهان، والصبر ضياء.", "صحيح مسلم ٢٢٣ · من الحديث"},
            {"فإن الله جميل يحب الجمال.", "صحيح مسلم ٩١ · من الحديث"},
        },
        {
            {"فإن مع العسر يسرًا.", "الشرح ٥"},
            {"إن مع العسر يسرًا.", "الشرح ٦"},
            {"ولسوف يعطيك ربك فترضى.", "الضحى ٥"},
            {"وأما بنعمة ربك فحدث.", "الضحى ١١"},
            {"والآخرة خير وأبقى.", "الأعلى ١٧"},
            {"فاذكروني أذكركم واشكروا لي ولا تكفرون.", "البقرة ١٥٢"},
            {"ألا بذكر الله تطمئن القلوب.", "الرعد ٢٨ · من الآية"},
            {"فمن يعمل مثقال ذرة خيرًا يره.", "الزلزلة ٧"},
            {"إن الله مع الصابرين.", "البقرة ١٥٣ · من الآية"},
            {"وما توفيقي إلا بالله عليه توكلت وإليه أنيب.", "هود ٨٨ · من الآية"},
        },
    };

    private ReminderContent() { }

    static int pick(int topics, int sequence) {
        int count = Integer.bitCount(topics & ALL);
        if (count == 0) return -1;
        int categoryIndex = Math.floorMod(sequence, count);
        int row = Math.floorMod(Math.floorDiv(sequence, count), TEXTS[0].length);
        for (int group = 0; group < TEXTS.length; group++) {
            if ((topics & (1 << group)) != 0 && categoryIndex-- == 0) {
                return group * TEXTS[0].length + row;
            }
        }
        return -1;
    }

    static JSONObject item(int id) {
        int length = TEXTS[0].length;
        JSONObject item = new JSONObject();
        if (id < 0 || id >= TEXTS.length * length) return item;
        int group = id / length;
        String[] text = TEXTS[group][id % length];
        try {
            return item.put("title", TITLES[group]).put("text", text[0]).put("source", text[1]);
        } catch (JSONException ignored) {
            return item;
        }
    }
}
