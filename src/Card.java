public class Card {
    private static final char[] faces = {'J','9','A','T','K','Q','8','7'};
    private static final int[] points = {3,2,1,1,0,0,0,0};
    private static final char[] suites = {'S','D','C','H'};

    private final char face;
    private final char suite;
    private final int point;
    private final int priority;

    Card(char Suite) {
        this.suite = Suite;
        this.face = '0';
        this.point = 0;
        this.priority = 0;
    }

    Card(int n){
        face = faces[n%8];
        suite = suites[n/8];
        point = points[n%8];
        priority = 7 - n%8;
    }

    @Override
    public String toString() {
        return face + "(" + suite + ")";
    }

    public char getFace() {
        return face;
    }

    public char getSuite() {
        return suite;
    }

    public int getPoint() {
        return point;
    }

    public int getPriority() {
        return priority;
    }
}
